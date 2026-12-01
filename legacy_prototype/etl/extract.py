"""EXTRACT - capa Bronze.

Descarga las fuentes oficiales tal cual llegan (sin transformar) y guarda
cada respuesta cruda con su metadato de linaje (URL, fecha, hash SHA-256).
Buenas prácticas aplicadas:
  * Reintentos con backoff exponencial y timeouts.
  * Inmutabilidad: el crudo nunca se edita; se versiona por fecha de corte.
  * Idempotencia: si el crudo del día ya existe, se reutiliza (salvo --refresh).
  * Linaje: manifest.jsonl con cada extracción.
"""
from __future__ import annotations

import hashlib
import json
import logging
import time
from datetime import date, datetime, timezone
from pathlib import Path

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

log = logging.getLogger("etl.extract")

USER_AGENT = "macro-colombia-etl/1.0 (+open data pipeline)"


def _session() -> requests.Session:
    s = requests.Session()
    retry = Retry(total=4, backoff_factor=1.5,
                  status_forcelist=(429, 500, 502, 503, 504),
                  allowed_methods=("GET",))
    s.mount("https://", HTTPAdapter(max_retries=retry))
    s.headers.update({"User-Agent": USER_AGENT})
    return s


class Extractor:
    def __init__(self, bronze_dir: Path, refresh: bool = False):
        self.cut = date.today().isoformat()
        self.dir = bronze_dir / self.cut
        self.dir.mkdir(parents=True, exist_ok=True)
        self.refresh = refresh
        self.http = _session()
        self.manifest = bronze_dir / "manifest.jsonl"

    def fetch(self, source: str, name: str, url: str, params: dict | None = None,
              ext: str = "json", timeout: int = 120) -> Path:
        path = self.dir / source / f"{name}.{ext}"
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists() and not self.refresh:
            log.info("cache  %-9s %s", source, name)
            return path
        t0 = time.time()
        r = self.http.get(url, params=params, timeout=timeout)
        if r.status_code == 404 and "NoResults" in r.text:
            path.write_bytes(b"")
        else:
            r.raise_for_status()
            path.write_bytes(r.content)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        rec = {
            "extracted_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "cut_date": self.cut, "source": source, "dataset": name,
            "url": r.url, "status": r.status_code, "bytes": path.stat().st_size,
            "sha256": digest, "seconds": round(time.time() - t0, 2),
        }
        with self.manifest.open("a") as fh:
            fh.write(json.dumps(rec) + "\n")
        log.info("fetch  %-9s %-28s %8d bytes  %.1fs", source, name, rec["bytes"], rec["seconds"])
        return path

    # ------------------------------------------------------------ fuentes
    def world_bank(self, indicator: str, iso3_list: list[str], start: int) -> Path:
        url = f"https://api.worldbank.org/v2/country/{';'.join(iso3_list)}/indicator/{indicator}"
        params = {"format": "json", "date": f"{start}:{date.today().year}", "per_page": 20000}
        return self.fetch("WB", indicator, url, params)

    def bis(self, flow: str, key: str, start: str, name: str) -> Path:
        url = f"https://stats.bis.org/api/v2/data/dataflow/BIS/{flow}/1.0/{key}"
        return self.fetch("BIS", name, url, {"format": "csv", "startPeriod": start}, ext="csv")

    def oecd(self, flow: str, key: str, start: str, name: str) -> Path:
        url = f"https://sdmx.oecd.org/public/rest/data/{flow}/{key}"
        return self.fetch("OECD", name, url,
                          {"startPeriod": start, "format": "csvfile"}, ext="csv", timeout=240)

    def trm(self) -> Path:
        url = "https://www.datos.gov.co/resource/32sa-8pi3.json"
        params = {"$limit": 50000, "$order": "vigenciadesde ASC",
                  "$where": "vigenciadesde >= '2005-01-01T00:00:00'"}
        return self.fetch("DATOSGOV", "TRM", url, params)
