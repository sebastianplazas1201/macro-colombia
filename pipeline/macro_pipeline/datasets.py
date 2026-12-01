"""Especificación de cada dataset, generada a partir de config/catalog.yml.

Cada DatasetSpec sabe:
  * fetch()        -> descargar el crudo (bytes + URL efectiva)
  * probe(marker)  -> consultar si la fuente publicó algo nuevo (barato)
  * parse(path)    -> convertir el crudo al esquema canónico (silver)
  * indicators     -> qué indicadores produce (para el diccionario y el linaje)
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Callable

import pandas as pd

from . import parsers as P
from .http import get, session
from .settings import catalog


@dataclass
class Fetched:
    content: bytes
    url: str


@dataclass
class DatasetSpec:
    dataset_id: str
    source_id: str
    title: str
    ext: str
    fetch: Callable[[], Fetched]
    parse: Callable[[Path], pd.DataFrame]
    probe_kind: str
    indicators: list[dict] = field(default_factory=list)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


# ------------------------------------------------------------------ probes
def probe_source(source_id: str, specs: list[DatasetSpec], cursor: dict) -> dict:
    """Devuelve {dataset_id: marcador_nuevo} solo para los datasets que cambiaron.

    `cursor` es {dataset_id: marcador_anterior}. Un marcador es un texto opaco que
    cambia cuando la fuente publica: fecha de actualización, epoch o hash.
    """
    changed = {}
    if source_id == "WB":   # un solo endpoint de metadatos cubre todos los indicadores WDI
        meta = get("https://api.worldbank.org/v2/sources/2", {"format": "json"}, timeout=60).json()
        marker = f"wdi-lastupdated:{meta[1][0]['lastupdated']}"
        for s in specs:
            if cursor.get(s.dataset_id) != marker:
                changed[s.dataset_id] = marker
    elif source_id == "DATOSGOV":
        meta = get("https://www.datos.gov.co/api/views/32sa-8pi3.json", timeout=60).json()
        marker = f"rowsUpdatedAt:{meta['rowsUpdatedAt']}"
        for s in specs:
            if cursor.get(s.dataset_id) != marker:
                changed[s.dataset_id] = marker
    elif source_id == "OECD":   # SDMX updatedAfter: 404 = sin cambios desde la última verificación
        for s in specs:
            last = cursor.get(s.dataset_id)
            if not last:
                changed[s.dataset_id] = f"checked:{_now()}"
                continue
            since = last.split("checked:")[-1]
            url = s.fetch.__dict__.get("probe_url")
            r = get(url, {"updatedAfter": since, "format": "csvfile"}, timeout=120)
            if r.status_code == 200 and len(r.content) > 50:
                changed[s.dataset_id] = f"checked:{_now()}"
    elif source_id == "BIS":    # ETag aleatorio por petición: se usa el hash del contenido
        for s in specs:
            marker = f"sha256:{_sha(s.fetch().content)}"
            if cursor.get(s.dataset_id) != marker:
                changed[s.dataset_id] = marker
    return changed


# ------------------------------------------------------------------ builders
def _fetcher(url: str, params: dict | None = None, timeout: int = 180, allow_empty_404: bool = False):
    def fetch() -> Fetched:
        r = get(url, params, timeout=timeout)
        if allow_empty_404 and r.status_code == 404 and "NoResults" in r.text:
            return Fetched(b"", r.url)
        r.raise_for_status()
        return Fetched(r.content, r.url)
    return fetch


def build_specs() -> list[DatasetSpec]:
    cat = catalog()
    p = cat["project"]
    countries = cat["countries"]
    iso3 = ";".join(c["iso3"] for c in countries)
    iso2_map = {c["iso2"]: c["iso3"] for c in countries if c["iso3"] != "LCN"}
    areas = "+".join(iso2_map)
    specs: list[DatasetSpec] = []

    for ind in cat["wb_indicators"]:
        specs.append(DatasetSpec(
            dataset_id=f"wb_{ind['id'].lower()}", source_id="WB", title=f"Banco Mundial · {ind['name']}", ext="json",
            fetch=_fetcher(f"https://api.worldbank.org/v2/country/{iso3}/indicator/{ind['code']}",
                           {"format": "json", "date": f"{p['start_year']}:{date.today().year}", "per_page": 20000}),
            parse=lambda path, i=ind["id"]: P.world_bank(path, i), probe_kind="source_lastupdated",
            indicators=[dict(ind, freq="A", source="WB")]))

    for s in cat["bis_series"]:
        key = s["key"].format(areas=areas)
        specs.append(DatasetSpec(
            dataset_id=f"bis_{s['id'].lower()}", source_id="BIS", title=f"BIS · {s['name']}", ext="csv",
            fetch=_fetcher(f"https://stats.bis.org/api/v2/data/dataflow/BIS/{s['flow']}/1.0/{key}",
                           {"format": "csv", "startPeriod": p["start_month"]}, allow_empty_404=True),
            parse=lambda path, i=s["id"]: P.bis(path, i, iso2_map), probe_kind="content_sha256",
            indicators=[dict(id=s["id"], name=s["name"], unit=s["unit"], topic=s["topic"], freq="M",
                             source="BIS", code=s["flow"])]))

    q = cat["oecd_qna"]
    url = f"https://sdmx.oecd.org/public/rest/data/{q['flow']}/{q['key']}"
    f = _fetcher(url, {"startPeriod": p["start_quarter"], "format": "csvfile"}, timeout=300)
    f.probe_url = url
    qna_inds = []
    names = {"REAL": "volumen encadenado, miles de millones COP", "NOM": "precios corrientes, miles de millones COP"}
    for code, name in list(q["activities"].items()) + [("TOTAL", "Valor agregado total")]:
        for pb, desc in names.items():
            qna_inds.append(dict(id=f"QVA_{code}_{pb}", name=f"VA {name} ({desc})", unit="COP mm",
                                 topic="Sectores", freq="Q", source="OECD", code=f"B1G.{code}"))
    for code, name in q["demand"].items():
        for pb, desc in names.items():
            qna_inds.append(dict(id=f"QDEM_{code}_{pb}", name=f"{name} ({desc})", unit="COP mm",
                                 topic="Demanda", freq="Q", source="OECD", code=code))
    specs.append(DatasetSpec("oecd_qna_col", "OECD", "OCDE · Cuentas nacionales trimestrales de Colombia (DANE)", "csv",
                             f, lambda path: P.oecd_qna(path, q), "sdmx_updatedAfter", qna_inds))

    cc = cat["oecd_confidence"]
    url = f"https://sdmx.oecd.org/public/rest/data/{cc['flow']}/{cc['key']}"
    f = _fetcher(url, {"startPeriod": p["start_month"], "format": "csvfile"}, timeout=300)
    f.probe_url = url
    specs.append(DatasetSpec("oecd_confidence", "OECD", "OCDE · Confianza del consumidor y empresarial", "csv",
                             f, lambda path: P.oecd_confidence(path, cc["measures"]), "sdmx_updatedAfter",
                             [dict(id=m["id"], name=m["name"], unit=m["unit"], topic="Confianza", freq="M",
                                   source="OECD", code=k) for k, m in cc["measures"].items()]))

    w = cat["imf_weo"]
    weo_countries = sorted(c["iso3"] for c in countries if c["region"] in ("Suramérica", "Referencia"))
    weo_url = f"https://api.imf.org/external/sdmx/2.1/data/{w['flow']}/{'+'.join(weo_countries)}.{'+'.join(w['indicators'])}.A"

    def weo_fetch() -> Fetched:   # API oficial SDMX del FMI; CSV vía cabecera Accept
        r = session().get(weo_url, params={"startPeriod": w["start_year"]}, timeout=180,
                          headers={"Accept": "application/vnd.sdmx.data+csv;version=1.0.0"})
        r.raise_for_status()
        return Fetched(r.content, r.url)

    specs.append(DatasetSpec(
        "imf_weo", "IMF", "FMI · World Economic Outlook (historia y proyecciones)", "csv", weo_fetch,
        lambda path: P.imf_weo(path, w["indicators"], set(weo_countries)), "manual_request",
        [dict(id=m["id"], name=m["name"], unit=m["unit"], topic="Proyecciones", freq="A", source="IMF", code=c)
         for c, m in w["indicators"].items()]
        + [dict(id="WEO_LAST_ACTUAL", name="Último año observado (después = proyección FMI)", unit="año",
                topic="Proyecciones", freq="A", source="IMF", code="LATEST_ACTUAL_ANNUAL_DATA")]))

    specs.append(DatasetSpec(
        "datosgov_trm", "DATOSGOV", "datos.gov.co · TRM diaria (Superfinanciera)", "json",
        _fetcher("https://www.datos.gov.co/resource/32sa-8pi3.json",
                 {"$limit": 50000, "$order": "vigenciadesde ASC",
                  "$where": "vigenciadesde >= '2005-01-01T00:00:00'"}),
        P.trm, "metadata_rowsUpdatedAt",
        [dict(id="TRM", name="Tasa Representativa del Mercado (COP/USD, diaria)", unit="COP",
              topic="Tasa de cambio", freq="D", source="DATOSGOV", code="32sa-8pi3")]))
    return specs


SPECS: list[DatasetSpec] = build_specs()
SPEC_BY_ID = {s.dataset_id: s for s in SPECS}


def specs_for(source_id: str) -> list[DatasetSpec]:
    return [s for s in SPECS if s.source_id == source_id]


def dump_markers(m: dict) -> str:
    return json.dumps(m, sort_keys=True)
