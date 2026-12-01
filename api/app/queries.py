"""Consultas de negocio. Las usan los endpoints REST y las herramientas del asistente de IA,
así la web y la IA siempre muestran exactamente las mismas cifras."""
from __future__ import annotations

from datetime import date

from .db import manifest, rows

# Vistas analíticas expuestas (lista blanca: nada de SQL libre desde afuera)
VIEWS = {
    "gdp_region":       ("v_gdp_region", "year", "Colombia vs Suramérica: PIB, ranking, participación y crecimiento"),
    "monetary":         ("v_monetary", "period", "Tasa de política, inflación anual y mensual, tasa real"),
    "fdi":              ("v_fdi", "year", "Inversión extranjera directa neta por país"),
    "fx":               ("v_fx", "period", "Tasa de cambio vs USD: variación e índice base ene-2020"),
    "trm_monthly":      ("v_trm_monthly", "period", "TRM mensual: promedio, mínimo, máximo y cierre"),
    "sector_quarterly": ("v_sector_quarterly", "period", "PIB por ramas: participación, crecimiento y contribución"),
    "demand_quarterly": ("v_demand_quarterly", "period", "Componentes del gasto: participación, crecimiento y contribución"),
    "confidence":       ("v_confidence", "period", "Confianza del consumidor y empresarial (OCDE)"),
    "weo":              ("v_weo", "year", "FMI WEO: crecimiento, inflación, desempleo, cuenta corriente y deuda, "
                                          "historia y proyecciones (is_projection)"),
}
# Qué indicadores alimentan cada vista (para enlazar cada gráfico con sus releases)
VIEW_INDICATORS = {
    "gdp_region": ["GDP_USD", "GDP_GROWTH", "GDP_PC_PPP"], "monetary": ["POLICY_RATE", "CPI_YOY", "CPI_INDEX"],
    "fdi": ["FDI_USD", "FDI_GDP"], "fx": ["FX_USD_AVG"], "trm_monthly": ["TRM"],
    "sector_quarterly": ["QVA_TOTAL_REAL", "QDEM_B1GQ_REAL"], "demand_quarterly": ["QDEM_B1GQ_REAL"],
    "confidence": ["CCI", "BCI"],
    "weo": ["WEO_GDP_GROWTH", "WEO_CPI", "WEO_UNEMP", "WEO_CA_GDP", "WEO_DEBT_GDP"],
}


def list_indicators(topic: str | None = None) -> list[dict]:
    sql = """SELECT i.indicator_id, i.indicator_name, i.unit, i.topic, i.freq, i.source_id, i.source_name,
                    i.dataset_id, min(f.period) AS first_period, max(f.period) AS last_period,
                    count(DISTINCT f.country_iso3) AS countries
             FROM dim_indicator i LEFT JOIN fact_observation f USING (indicator_id)
             WHERE (? IS NULL OR i.topic = ?) GROUP BY ALL ORDER BY i.topic, i.indicator_id"""
    return rows(sql, [topic, topic])


def list_countries() -> list[dict]:
    return rows("SELECT * FROM dim_country ORDER BY is_focus DESC, region, country_name")


def get_series(indicator_id: str, countries: list[str] | None = None, start: str | None = None,
               end: str | None = None, limit: int = 5000) -> list[dict]:
    sql = """SELECT f.indicator_id, f.country_iso3, c.country_name, f.freq, f.period, f.value,
                    f.source_id, f.release_id
             FROM fact_observation f JOIN dim_country c USING (country_iso3)
             WHERE f.indicator_id = ?
               AND (? IS NULL OR list_contains(?, f.country_iso3))
               AND (? IS NULL OR f.period >= CAST(? AS DATE))
               AND (? IS NULL OR f.period <= CAST(? AS DATE))
             ORDER BY f.country_iso3, f.period LIMIT ?"""
    cs = countries or None
    return rows(sql, [indicator_id, cs, cs, start, start, end, end, limit])


def get_view(name: str, countries: list[str] | None = None, start: str | None = None,
             end: str | None = None) -> list[dict]:
    table, tcol, _ = VIEWS[name]
    where, params = [], []
    if countries and name in {"gdp_region", "monetary", "fdi", "fx", "confidence", "weo"}:
        where.append("list_contains(?, country_iso3)")
        params.append(countries)
    if start:
        where.append(f"{tcol} >= ?" if tcol == "year" else f"{tcol} >= CAST(? AS DATE)")
        params.append(int(start[:4]) if tcol == "year" else start)
    if end:
        where.append(f"{tcol} <= ?" if tcol == "year" else f"{tcol} <= CAST(? AS DATE)")
        params.append(int(end[:4]) if tcol == "year" else end)
    sql = f"SELECT * FROM {table}" + (" WHERE " + " AND ".join(where) if where else "") + f" ORDER BY {tcol}"
    return rows(sql, params)


def view_provenance(name: str) -> list[dict]:
    """Releases vigentes que alimentan una vista (lo que muestra el botón 'Fuente' de cada gráfico)."""
    inds = VIEW_INDICATORS.get(name, [])
    return rows("""SELECT DISTINCT i.indicator_id, i.indicator_name, r.release_id, r.source_id, r.source_name,
                          r.url, r.marker, r.extracted_at, r.sha256, r.license
                   FROM dim_indicator i
                   JOIN (SELECT indicator_id, arg_max(release_id, published_in_warehouse_at) AS release_id
                         FROM fact_observation GROUP BY 1) last USING (indicator_id)
                   JOIN (SELECT sr.*, s.license FROM source_release sr JOIN meta.source s USING (source_id)) r
                     USING (release_id)
                   WHERE list_contains(?, i.indicator_id) ORDER BY i.indicator_id""", [inds])


def _latest(indicator_id: str, country: str = "COL", lag_months: int | None = None) -> dict | None:
    r = rows("""SELECT period, value, release_id, source_id FROM fact_observation
                WHERE indicator_id = ? AND country_iso3 = ? ORDER BY period DESC LIMIT 1""", [indicator_id, country])
    if not r:
        return None
    out = r[0]
    if lag_months:
        prev = rows("""SELECT value FROM fact_observation WHERE indicator_id=? AND country_iso3=?
                       AND period = CAST(CAST(? AS DATE) - to_months(CAST(? AS INTEGER)) AS DATE)""",
                    [indicator_id, country, out["period"], lag_months])
        out["previous"] = prev[0]["value"] if prev else None
    return out


def get_kpis() -> dict:
    """KPIs de cabecera de Colombia; cada uno con período y release de origen."""
    def kpi(key, label, unit, src, change=None, change_unit="pp", good=None):
        if not src:
            return None
        k = {"key": key, "label": label, "unit": unit, "value": src["value"], "period": src["period"],
             "release_id": src["release_id"], "source_id": src["source_id"], "good": good}
        if change is not None:
            k.update(change=change, change_unit=change_unit)
        return k

    cpi = _latest("CPI_YOY", lag_months=12)
    pol = _latest("POLICY_RATE", lag_months=12)
    gdp = rows("""SELECT period, growth_yoy AS value, lag(growth_yoy) OVER (ORDER BY period) AS previous
                  FROM v_demand_quarterly WHERE component='B1GQ' ORDER BY period DESC LIMIT 2""")
    gdp_rel = _latest("QDEM_B1GQ_REAL")
    trm = rows("SELECT period, trm_close AS value, last_day FROM v_trm_monthly ORDER BY period DESC LIMIT 13")
    trm_rel = _latest("TRM")
    fdi = rows("SELECT year, fdi_usd FROM v_fdi WHERE country_iso3='COL' ORDER BY year DESC LIMIT 2")
    fdi_rel = _latest("FDI_USD")
    cci = _latest("CCI", lag_months=12)
    reg = rows("SELECT * FROM v_gdp_region WHERE country_iso3='COL' ORDER BY year DESC LIMIT 1")
    diff = lambda a, b: None if a is None or b is None else a - b  # noqa: E731
    pct = lambda a, b: None if a is None or not b else 100 * (a / b - 1)  # noqa: E731

    items = [
        kpi("gdp_growth", "Crecimiento del PIB real, anual", "%",
            {**gdp_rel, "value": gdp[0]["value"], "period": gdp[0]["period"]} if gdp and gdp_rel else None,
            diff(gdp[0]["value"], gdp[0]["previous"]) if gdp else None, "pp", "up"),
        kpi("cpi", "Inflación anual (IPC)", "%", cpi, diff(cpi["value"], cpi.get("previous")) if cpi else None, "pp", "down"),
        kpi("policy_rate", "Tasa de política BanRep", "%", pol,
            diff(pol["value"], pol.get("previous")) if pol else None, "pp", "neutral"),
        kpi("real_rate", "Tasa real ex-post", "%",
            {**pol, "value": diff(pol["value"], cpi["value"]), "period": cpi["period"]} if pol and cpi else None),
        kpi("trm", "TRM (COP por USD)", "COP",
            {**trm_rel, "value": trm[0]["value"], "period": trm[0]["last_day"]} if trm and trm_rel else None,
            pct(trm[0]["value"], trm[12]["value"]) if len(trm) > 12 else None, "%", "neutral"),
        kpi("fdi", "Inversión extranjera directa", "USD mm",
            {**fdi_rel, "value": fdi[0]["fdi_usd"] / 1e9, "period": f"{fdi[0]['year']}-01-01"} if fdi and fdi_rel else None,
            pct(fdi[0]["fdi_usd"], fdi[1]["fdi_usd"]) if len(fdi) > 1 else None, "%", "up"),
        kpi("cci", "Confianza del consumidor (OCDE)", "índice", cci,
            diff(cci["value"], cci.get("previous")) if cci else None, "pts", "up"),
    ]
    region = None
    if reg:
        r = reg[0]
        region = {"year": r["year"], "rank_gdp": r["rank_gdp"], "share_sa_gdp": r["share_sa_gdp"],
                  "gdp_usd_bn": r["gdp_usd"] / 1e9}
    return {"items": [i for i in items if i], "region": region, "inflation_target": {"center": 3.0, "low": 2.0, "high": 4.0},
            "published_at": manifest().get("published_at")}


def get_lineage(indicator_id: str, country: str, period: str) -> dict:
    """Cadena completa de un dato: todas sus versiones, la release de cada una y la ruta de transformación."""
    history = rows("""SELECT h.value, h.release_id, h.valid_from, h.valid_to, h.is_current, h.source_url,
                             h.source_marker, h.extracted_at, h.sha256, h.raw_path, r.source_name, r.dataset_title
                      FROM observation_history h LEFT JOIN source_release r USING (release_id)
                      WHERE h.indicator_id=? AND h.country_iso3=? AND h.period=CAST(? AS DATE)
                      ORDER BY h.valid_from""", [indicator_id, country, period])
    for h in history:  # datos cargados antes de usar rutas relativas: nunca exponer rutas locales
        if h.get("raw_path") and "/data/" in h["raw_path"]:
            h["raw_path"] = h["raw_path"].split("/data/", 1)[1]
    ind = rows("SELECT * FROM dim_indicator WHERE indicator_id=?", [indicator_id])
    dq = rows("""SELECT check_name, severity, status, detail FROM meta.dq_result
                 WHERE release_id = ? ORDER BY check_name""", [history[-1]["release_id"]]) if history else []
    return {
        "indicator": ind[0] if ind else None, "country_iso3": country, "period": period,
        "versions": history, "revisions": max(0, len(history) - 1), "quality_checks": dq,
        "pipeline": [
            {"step": "Fuente", "detail": ind[0]["source_name"] if ind else None},
            {"step": "Bronze", "detail": "Crudo inmutable guardado con SHA-256 (raw_path)"},
            {"step": "Silver", "detail": "Parser + contrato de datos pandera (parquet por release)"},
            {"step": "Warehouse", "detail": "core.observation_vintage (SCD2) + reglas DQ por release"},
            {"step": "dbt", "detail": "staging.stg_observation → marts.fact_observation → analytics.*"},
            {"step": "Publicación", "detail": "Snapshot validado (checks bloqueantes) servido por esta API"},
        ],
    }


def list_releases(limit: int = 50, dataset_id: str | None = None) -> list[dict]:
    return rows("""SELECT release_id, dataset_id, dataset_title, source_id, source_name, extracted_at, detected_at,
                          marker, rows, rows_new, rows_revised, rows_unchanged, sha256, url, status
                   FROM source_release WHERE (? IS NULL OR dataset_id = ?)
                   ORDER BY extracted_at DESC LIMIT ?""", [dataset_id, dataset_id, limit])


def source_freshness() -> list[dict]:
    return rows("SELECT * FROM source_freshness ORDER BY source_id")


def today() -> str:
    return date.today().isoformat()
