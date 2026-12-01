"""Carga al warehouse (DuckDB local; mismo modelo portable a PostgreSQL).

Modelo de trazabilidad:
  meta.source_release           una fila por publicación extraída (origen de cada dato)
  core.observation_vintage      SCD tipo 2: cada valor con su release, valid_from y valid_to
  meta.dq_result                resultado de cada regla de calidad por release

Regla de carga: una release nueva solo inserta llaves nuevas o valores revisados.
El valor anterior se cierra (valid_to) y queda en el historial. Nada se borra.
"""
from __future__ import annotations

import json
from pathlib import Path
from datetime import datetime, timezone

import duckdb
import pandas as pd

from .datasets import SPECS
from .releases import all_records, data_path
from .settings import DATA_DIR, RELEASES_DIR, WAREHOUSE_PATH, catalog, ensure_dirs


def _rel(path: str | None) -> str | None:
    """Rutas relativas a data/: el warehouse (y la web pública) nunca exponen rutas del equipo."""
    if not path:
        return path
    try:
        return data_path(path).resolve().relative_to(DATA_DIR.resolve()).as_posix()
    except ValueError:
        return Path(path).name

DDL = """
CREATE SCHEMA IF NOT EXISTS meta;
CREATE SCHEMA IF NOT EXISTS core;
CREATE TABLE IF NOT EXISTS meta.source (
  source_id VARCHAR PRIMARY KEY, source_name VARCHAR, url VARCHAR, license VARCHAR,
  probe_kind VARCHAR, poll_minutes INTEGER, sla_hours INTEGER);
CREATE TABLE IF NOT EXISTS meta.dataset (
  dataset_id VARCHAR PRIMARY KEY, source_id VARCHAR, title VARCHAR, probe_kind VARCHAR);
CREATE TABLE IF NOT EXISTS meta.indicator (
  indicator_id VARCHAR PRIMARY KEY, indicator_name VARCHAR, unit VARCHAR, topic VARCHAR,
  freq VARCHAR, source_id VARCHAR, source_code VARCHAR, dataset_id VARCHAR);
CREATE TABLE IF NOT EXISTS meta.country (
  country_iso3 VARCHAR PRIMARY KEY, country_iso2 VARCHAR, country_name VARCHAR, region VARCHAR,
  currency VARCHAR, is_focus BOOLEAN);
CREATE TABLE IF NOT EXISTS meta.sector (
  sector_code VARCHAR PRIMARY KEY, sector_name VARCHAR, sector_group VARCHAR, sort_order INTEGER);
CREATE TABLE IF NOT EXISTS meta.source_release (
  release_id VARCHAR PRIMARY KEY, dataset_id VARCHAR, source_id VARCHAR, url VARCHAR, marker VARCHAR,
  detected_at TIMESTAMPTZ, extracted_at TIMESTAMPTZ, sha256 VARCHAR, raw_path VARCHAR, silver_path VARCHAR,
  bytes BIGINT, rows BIGINT, status VARCHAR, error VARCHAR,
  loaded_at TIMESTAMPTZ, rows_new BIGINT, rows_revised BIGINT, rows_unchanged BIGINT);
CREATE TABLE IF NOT EXISTS meta.dq_result (
  release_id VARCHAR, check_name VARCHAR, severity VARCHAR, status VARCHAR, detail VARCHAR, checked_at TIMESTAMPTZ);
CREATE TABLE IF NOT EXISTS meta.probe_log (
  source_id VARCHAR, checked_at TIMESTAMPTZ, ok BOOLEAN, changed VARCHAR, error VARCHAR);
CREATE TABLE IF NOT EXISTS core.observation_vintage (
  indicator_id VARCHAR NOT NULL, country_iso3 VARCHAR NOT NULL, freq VARCHAR NOT NULL, period DATE NOT NULL,
  value DOUBLE NOT NULL, release_id VARCHAR NOT NULL, dataset_id VARCHAR NOT NULL,
  valid_from TIMESTAMPTZ NOT NULL, valid_to TIMESTAMPTZ, is_current BOOLEAN NOT NULL);
CREATE INDEX IF NOT EXISTS ix_vint_key ON core.observation_vintage(indicator_id, country_iso3, freq, period);
"""

SECTORS = [
    ("A", "Agropecuario, silvicultura y pesca", "Primario", 1),
    ("BTE_C", "Minas, electricidad, gas y agua", "Primario", 2),
    ("C", "Industria manufacturera", "Secundario", 3),
    ("F", "Construcción", "Secundario", 4),
    ("GTI", "Comercio, transporte y alojamiento", "Terciario", 5),
    ("J", "Información y comunicaciones", "Terciario", 6),
    ("K", "Actividades financieras y de seguros", "Terciario", 7),
    ("L", "Actividades inmobiliarias", "Terciario", 8),
    ("M_N", "Actividades profesionales y de apoyo", "Terciario", 9),
    ("OTQ", "Admin. pública, educación y salud", "Terciario", 10),
    ("RTU", "Artes, entretenimiento y otros", "Terciario", 11),
    ("D21X31", "Impuestos menos subvenciones", "Ajuste", 12),
    ("TOTAL", "Valor agregado total", "Total", 13),
]

# Reglas de calidad por release: (indicador, mín, máx). Fuera de rango = advertencia registrada.
RANGE_RULES = {"POLICY_RATE": (-1, 200), "CPI_YOY": (-30, 1e6), "GDP_GROWTH": (-40, 60),
               "FDI_GDP": (-50, 100), "TRM": (500, 10000), "CCI": (80, 120), "BCI": (80, 120)}


def connect(read_only: bool = False) -> duckdb.DuckDBPyConnection:
    ensure_dirs()
    return duckdb.connect(str(WAREHOUSE_PATH), read_only=read_only)


def init(con) -> None:
    con.execute(DDL)
    cat = catalog()
    mon = cat.get("monitoring", {})
    con.execute("DELETE FROM meta.source")
    con.executemany("INSERT INTO meta.source VALUES (?,?,?,?,?,?,?)",
                    [(k, v["name"], v["url"], v["license"], mon.get(k, {}).get("probe"),
                      mon.get(k, {}).get("poll_minutes"), mon.get(k, {}).get("sla_hours"))
                     for k, v in cat["sources"].items()])
    con.execute("DELETE FROM meta.dataset; DELETE FROM meta.indicator; DELETE FROM meta.country; DELETE FROM meta.sector")
    con.executemany("INSERT INTO meta.dataset VALUES (?,?,?,?)",
                    [(s.dataset_id, s.source_id, s.title, s.probe_kind) for s in SPECS])
    con.executemany("INSERT INTO meta.indicator VALUES (?,?,?,?,?,?,?,?)",
                    [(i["id"], i["name"], i["unit"], i["topic"], i["freq"], i["source"], i.get("code"), s.dataset_id)
                     for s in SPECS for i in s.indicators])
    con.executemany("INSERT INTO meta.country VALUES (?,?,?,?,?,?)",
                    [(c["iso3"], c["iso2"], c["name"], c["region"], c["currency"], bool(c.get("focus")))
                     for c in cat["countries"]])
    con.executemany("INSERT INTO meta.sector VALUES (?,?,?,?)", SECTORS)


def _dq(df: pd.DataFrame, release_id: str) -> tuple[pd.DataFrame, list[tuple]]:
    now = datetime.now(timezone.utc)
    res = []
    nulls = int(df["value"].isna().sum())
    df = df[df["value"].notna()]
    res.append((release_id, "valores_nulos_descartados", "info", "ok", str(nulls), now))
    key = ["indicator_id", "country_iso3", "freq", "period"]
    dups = int(df.duplicated(key).sum())
    res.append((release_id, "llave_unica", "error", "ok" if dups == 0 else "fail", str(dups), now))
    df = df.drop_duplicates(key, keep="last")
    known = set(c["iso3"] for c in catalog()["countries"])
    unknown = int((~df["country_iso3"].isin(known)).sum())
    df = df[df["country_iso3"].isin(known)]
    res.append((release_id, "paises_fuera_de_catalogo", "info", "ok", str(unknown), now))
    for ind, (lo, hi) in RANGE_RULES.items():
        m = (df["indicator_id"] == ind) & ~df["value"].between(lo, hi)
        if (df["indicator_id"] == ind).any():
            res.append((release_id, f"rango_{ind}", "warn", "ok" if not m.any() else "warn", str(int(m.sum())), now))
    return df, res


def load_pending(con) -> list[dict]:
    """Carga al warehouse las releases parseadas que aún no se cargaron, en orden de extracción."""
    init(con)
    loaded = set(r[0] for r in con.execute(
        "SELECT release_id FROM meta.source_release WHERE loaded_at IS NOT NULL").fetchall())
    recs = sorted([r for r in all_records() if r["status"] == "parsed" and r["release_id"] not in loaded],
                  key=lambda r: r["extracted_at"])
    # Las releases fallidas también quedan registradas para auditoría
    for r in all_records():
        if r["status"] == "failed":
            con.execute("INSERT OR IGNORE INTO meta.source_release (release_id, dataset_id, source_id, url, marker, "
                        "detected_at, extracted_at, sha256, raw_path, bytes, status, error) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                        [r["release_id"], r["dataset_id"], r["source_id"], r["url"], r["marker"], r["detected_at"],
                         r["extracted_at"], r["sha256"], _rel(r["raw_path"]), r["bytes"], "failed", r["error"]])
    summary = []
    for r in recs:
        df = pd.read_parquet(data_path(r["silver_path"]))
        df, dq = _dq(df, r["release_id"])
        df["period"] = pd.to_datetime(df["period"]).dt.date
        df["dataset_id"] = r["dataset_id"]
        ts = r["extracted_at"]
        con.register("incoming", df[["indicator_id", "country_iso3", "freq", "period", "value", "release_id", "dataset_id"]])
        con.execute("BEGIN")
        try:
            counts = con.execute("""
                SELECT
                  SUM(CASE WHEN c.value IS NULL THEN 1 ELSE 0 END) AS new_rows,
                  SUM(CASE WHEN c.value IS NOT NULL AND abs(c.value - i.value) > 1e-9 * greatest(1, abs(c.value)) THEN 1 ELSE 0 END) AS revised,
                  SUM(CASE WHEN c.value IS NOT NULL AND abs(c.value - i.value) <= 1e-9 * greatest(1, abs(c.value)) THEN 1 ELSE 0 END) AS unchanged
                FROM incoming i LEFT JOIN core.observation_vintage c
                  ON c.is_current AND c.indicator_id=i.indicator_id AND c.country_iso3=i.country_iso3
                 AND c.freq=i.freq AND c.period=i.period""").fetchone()
            # 1) cerrar las versiones vigentes que la fuente revisó
            con.execute("""
                UPDATE core.observation_vintage c SET valid_to = CAST(? AS TIMESTAMPTZ), is_current = FALSE
                FROM incoming i
                WHERE c.is_current AND c.indicator_id=i.indicator_id AND c.country_iso3=i.country_iso3
                  AND c.freq=i.freq AND c.period=i.period
                  AND abs(c.value - i.value) > 1e-9 * greatest(1, abs(c.value))""", [ts])
            # 2) insertar llaves nuevas y valores revisados como versión vigente
            con.execute("""
                INSERT INTO core.observation_vintage
                SELECT i.indicator_id, i.country_iso3, i.freq, i.period, i.value, i.release_id, i.dataset_id,
                       CAST(? AS TIMESTAMPTZ), NULL, TRUE
                FROM incoming i
                WHERE NOT EXISTS (SELECT 1 FROM core.observation_vintage c
                                  WHERE c.is_current AND c.indicator_id=i.indicator_id AND c.country_iso3=i.country_iso3
                                    AND c.freq=i.freq AND c.period=i.period)""", [ts])
            con.executemany("INSERT INTO meta.dq_result VALUES (?,?,?,?,?,?)", dq)
            con.execute("DELETE FROM meta.source_release WHERE release_id = ?", [r["release_id"]])
            con.execute("""INSERT INTO meta.source_release VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, now(),?,?,?)""",
                        [r["release_id"], r["dataset_id"], r["source_id"], r["url"], r["marker"], r["detected_at"],
                         r["extracted_at"], r["sha256"], _rel(r["raw_path"]), _rel(r["silver_path"]), r["bytes"], r["rows"],
                         r["status"], r["error"], int(counts[0] or 0), int(counts[1] or 0), int(counts[2] or 0)])
            con.execute("COMMIT")
        except Exception:
            con.execute("ROLLBACK")
            raise
        finally:
            con.unregister("incoming")
        summary.append({"release_id": r["release_id"], "new": int(counts[0] or 0), "revised": int(counts[1] or 0),
                        "unchanged": int(counts[2] or 0)})
    _load_probe_log(con)
    return summary


def _load_probe_log(con) -> None:
    f = RELEASES_DIR / "_probes.jsonl"
    if not f.exists():
        return
    rows = [json.loads(line) for line in f.read_text().splitlines() if line.strip()]
    con.execute("DELETE FROM meta.probe_log")
    con.executemany("INSERT INTO meta.probe_log VALUES (?,?,?,?,?)",
                    [(r["source_id"], r["checked_at"], r["ok"], json.dumps(r.get("changed", {})), r.get("error"))
                     for r in rows[-5000:]])


def log_probe(source_id: str, ok: bool, changed: dict | None = None, error: str | None = None) -> None:
    """Escrito por los sensores (archivo, no DB) para no competir por el lock del warehouse."""
    ensure_dirs()
    rec = {"source_id": source_id, "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
           "ok": ok, "changed": changed or {}, "error": error}
    with (RELEASES_DIR / "_probes.jsonl").open("a") as fh:
        fh.write(json.dumps(rec) + "\n")


# ---------- solicitudes manuales de actualización (las escribe la API, las atiende el sensor) ----------
def _req_file(source_id: str) -> Path:
    return RELEASES_DIR / "_requests" / f"{source_id}.json"


def read_request(source_id: str) -> dict | None:
    f = _req_file(source_id)
    return json.loads(f.read_text()) if f.exists() else None


def ack_request(source_id: str, run_key: str) -> None:
    req = read_request(source_id) or {}
    req.update(picked_at=datetime.now(timezone.utc).isoformat(timespec="seconds"), run_key=run_key)
    tmp = _req_file(source_id).with_suffix(".tmp")
    tmp.write_text(json.dumps(req))
    tmp.replace(_req_file(source_id))


def fail_request(source_id: str, run_key: str, error: str) -> None:
    """Marca la solicitud manual como fallida (la rueda de la web muestra el error en vez de girar para siempre)."""
    req = read_request(source_id)
    if not req or req.get("run_key") != run_key:
        return
    req.update(failed_at=datetime.now(timezone.utc).isoformat(timespec="seconds"), error=error[:300])
    tmp = _req_file(source_id).with_suffix(".tmp")
    tmp.write_text(json.dumps(req))
    tmp.replace(_req_file(source_id))
