"""Registro de releases (trazabilidad de origen) y capas Bronze/Silver.

Una *release* es una versión publicada de un dataset tal como la sirvió la fuente.
Cada release queda con:
  release_id, dataset, fuente, URL efectiva, marcador de publicación de la fuente,
  fecha de detección y extracción, SHA-256 del crudo, ruta del crudo (bronze),
  ruta del parquet (silver), filas y estado.

El registro es un archivo JSONL por dataset (append-only), seguro para ejecutar
extracciones en paralelo. El warehouse lo carga después a `meta.source_release`.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import pandera.pandas as pa

from .datasets import DatasetSpec
from .settings import BRONZE_DIR, DATA_DIR, RELEASES_DIR, SILVER_DIR, ensure_dirs

# Contrato de datos de la capa silver (falla la release si no se cumple)
SILVER_CONTRACT = pa.DataFrameSchema({
    "indicator_id": pa.Column(str, nullable=False),
    "country_iso3": pa.Column(str, pa.Check.str_length(3, 3), nullable=False),
    "freq": pa.Column(str, pa.Check.isin(["A", "Q", "M", "D"])),
    "period": pa.Column("datetime64[ns]", nullable=False),
    "value": pa.Column(float, pa.Check(lambda s: pd.Series(s).abs() < 1e15, element_wise=False), nullable=True),
    "source_id": pa.Column(str, nullable=False),
}, strict=True, coerce=True)


@dataclass
class Release:
    release_id: str
    dataset_id: str
    source_id: str
    url: str
    marker: str | None
    detected_at: str
    extracted_at: str
    sha256: str
    raw_path: str
    silver_path: str | None
    bytes: int
    rows: int
    status: str          # parsed | unchanged | failed
    error: str | None = None


def _now() -> datetime:
    return datetime.now(timezone.utc)


def history(dataset_id: str) -> list[dict]:
    f = RELEASES_DIR / f"{dataset_id}.jsonl"
    if not f.exists():
        return []
    return [json.loads(line) for line in f.read_text().splitlines() if line.strip()]


def last_good(dataset_id: str) -> dict | None:
    good = [r for r in history(dataset_id) if r["status"] == "parsed"]
    return good[-1] if good else None


def rel_data(path) -> str | None:
    """Ruta relativa a data/ con «/»: el registro sirve igual en otro equipo (Mac, Windows, contenedor)."""
    if not path:
        return path
    try:
        return Path(path).resolve().relative_to(DATA_DIR.resolve()).as_posix()
    except ValueError:
        return str(path)


def data_path(path: str | None) -> Path | None:
    """Ruta real de un archivo del registro. Acepta relativas a data/ y absolutas de otro equipo (…/data/…)."""
    if not path:
        return None
    p = Path(path)
    if p.is_absolute() and p.exists():
        return p
    norm = str(path).replace("\\", "/")
    if "/data/" in norm:
        norm = norm.rsplit("/data/", 1)[1]
    return DATA_DIR / norm


def _append(rec: Release) -> None:
    with (RELEASES_DIR / f"{rec.dataset_id}.jsonl").open("a") as fh:
        fh.write(json.dumps(asdict(rec), ensure_ascii=False) + "\n")


def fingerprint(content: bytes, ext: str) -> str:
    """Huella del contenido para detectar publicaciones nuevas. En CSV ignora el orden de las filas
    (la OCDE devuelve las mismas filas en distinto orden en cada consulta). El SHA-256 que se guarda
    sigue siendo el del archivo crudo tal cual llegó."""
    if ext == "csv":
        lines = content.replace(b"\r\n", b"\n").split(b"\n")
        body = sorted(l for l in lines[1:] if l.strip())
        content = b"\n".join([lines[0], *body])
    return hashlib.sha256(content).hexdigest()


def _same_content(prev: dict, content: bytes, ext: str, sha: str) -> bool:
    if prev["sha256"] == sha:
        return True
    raw = data_path(prev.get("raw_path"))
    return bool(raw and raw.exists()) and fingerprint(raw.read_bytes(), ext) == fingerprint(content, ext)


def ingest(spec: DatasetSpec, marker: str | None = None, detected_at: str | None = None) -> Release:
    """Descarga, versiona y normaliza un dataset. Idempotente por contenido."""
    ensure_dirs()
    detected = detected_at or _now().isoformat(timespec="seconds")
    fetched = spec.fetch()
    sha = hashlib.sha256(fetched.content).hexdigest()
    prev = last_good(spec.dataset_id)
    ts = _now()
    if prev and _same_content(prev, fetched.content, spec.ext, sha):   # misma publicación: no se crea release nueva
        rec = Release(prev["release_id"], spec.dataset_id, spec.source_id, fetched.url, marker, detected,
                      ts.isoformat(timespec="seconds"), sha, prev["raw_path"], prev["silver_path"],
                      len(fetched.content), prev["rows"], "unchanged")
        return rec

    release_id = f"{spec.dataset_id}@{ts.strftime('%Y%m%dT%H%M%SZ')}"
    raw = BRONZE_DIR / spec.source_id / spec.dataset_id / f"{ts.strftime('%Y%m%dT%H%M%SZ')}_{sha[:12]}.{spec.ext}"
    raw.parent.mkdir(parents=True, exist_ok=True)
    raw.write_bytes(fetched.content)          # inmutable: nunca se sobrescribe
    rec = Release(release_id, spec.dataset_id, spec.source_id, fetched.url, marker, detected,
                  ts.isoformat(timespec="seconds"), sha, rel_data(raw), None, len(fetched.content), 0, "failed")
    try:
        df = spec.parse(raw) if fetched.content else pd.DataFrame(columns=list(SILVER_CONTRACT.columns))
        df = df.copy()
        df["value"] = pd.to_numeric(df["value"], errors="coerce")
        df = SILVER_CONTRACT.validate(df)
        silver = SILVER_DIR / spec.dataset_id / f"{ts.strftime('%Y%m%dT%H%M%SZ')}.parquet"
        silver.parent.mkdir(parents=True, exist_ok=True)
        df.assign(release_id=release_id).to_parquet(silver, index=False)
        rec.silver_path, rec.rows, rec.status = rel_data(silver), int(len(df)), "parsed"
    except Exception as e:  # la release queda registrada como fallida, con su crudo para auditoría
        rec.error = f"{type(e).__name__}: {e}"[:500]
    _append(rec)
    if rec.status == "failed":
        raise RuntimeError(f"Release {release_id} falló el contrato/parsing: {rec.error}")
    return rec


def all_records() -> list[dict]:
    out = []
    for f in sorted(RELEASES_DIR.glob("*.jsonl")):
        if f.name.startswith("_"):          # _probes, _alerts: bitácoras, no releases
            continue
        out += [json.loads(line) for line in f.read_text().splitlines() if line.strip()]
    return out
