"""PARSERS - capa Silver (reutilizado del prototipo).

Convierte cada formato crudo (JSON BM, SDMX-CSV BIS/OECD, Socrata) a UN
esquema canónico "largo" (tidy) con contrato de columnas fijo:

    indicator_id | country_iso3 | freq | period | value | source_id

  * freq: A (anual) | Q (trimestral) | M (mensual) | D (diario)
  * period: fecha ISO del primer día del período (clave temporal única)
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import pandas as pd

log = logging.getLogger("etl.transform")

COLUMNS = ["indicator_id", "country_iso3", "freq", "period", "value", "source_id"]


def _empty() -> pd.DataFrame:
    return pd.DataFrame(columns=COLUMNS)


def _period(label: pd.Series, freq: str) -> pd.Series:
    label = label.astype(str)
    if freq == "A":
        return pd.to_datetime(label.str[:4] + "-01-01")
    if freq == "Q":
        return pd.PeriodIndex(label.str.replace("-", ""), freq="Q").to_timestamp(how="start").to_series(index=label.index)
    if freq == "M":
        return pd.to_datetime(label.str[:7] + "-01")
    return pd.to_datetime(label.str[:10])


def world_bank(path: Path, indicator_id: str) -> pd.DataFrame:
    payload = json.loads(path.read_text())
    if len(payload) < 2 or not payload[1]:
        return _empty()
    df = pd.DataFrame([{
        "country_iso3": r["countryiso3code"] or r["country"]["id"],
        "label": r["date"], "value": r["value"]} for r in payload[1]])
    df["period"] = _period(df["label"], "A")
    df = df.assign(indicator_id=indicator_id, freq="A", source_id="WB")
    return df[COLUMNS]


def bis(path: Path, indicator_id: str, iso2_to_iso3: dict) -> pd.DataFrame:
    if path.stat().st_size == 0:
        return _empty()
    df = pd.read_csv(path, usecols=["REF_AREA", "TIME_PERIOD", "OBS_VALUE"], low_memory=False)
    df = df[df["REF_AREA"].isin(iso2_to_iso3)]
    df["country_iso3"] = df["REF_AREA"].map(iso2_to_iso3)
    df["value"] = pd.to_numeric(df["OBS_VALUE"], errors="coerce")
    df["period"] = _period(df["TIME_PERIOD"], "M")
    df = df.assign(indicator_id=indicator_id, freq="M", source_id="BIS")
    return df[COLUMNS]


def oecd_qna(path: Path, cfg: dict) -> pd.DataFrame:
    """PIB trimestral Colombia: oferta (ramas) y demanda (componentes).
    Precios: L = volumen encadenado (real), V = corrientes (nominal).
    Unidad de salida: miles de millones de COP.
    """
    d = pd.read_csv(path, low_memory=False)
    d = d[(d["UNIT_MEASURE"] == "XDC") & (d["TRANSFORMATION"] == "N") & d["PRICE_BASE"].isin(["L", "V"])]
    d["value"] = pd.to_numeric(d["OBS_VALUE"], errors="coerce") * (10.0 ** d["UNIT_MULT"].fillna(0)) / 1e9
    price = {"L": "REAL", "V": "NOM"}
    out = []

    # Oferta: valor agregado bruto por actividad (tabla T0101)
    sup = d[(d["TABLE_IDENTIFIER"] == "T0101") & (d["TRANSACTION"] == "B1G")]
    taxes = d[(d["TABLE_IDENTIFIER"] == "T0101") & (d["TRANSACTION"] == "D21X31")].assign(ACTIVITY="D21X31")
    sup = pd.concat([sup, taxes])
    piv = sup.pivot_table(index=["TIME_PERIOD", "PRICE_BASE"], columns="ACTIVITY", values="value", aggfunc="first")
    if {"BTE", "C"} <= set(piv.columns):   # Minas + electricidad/agua = BTE - C
        piv["BTE_C"] = piv["BTE"] - piv["C"]
    for act in list(cfg["activities"]) + ["_T"]:
        if act not in piv.columns:
            continue
        s = piv[act].dropna().reset_index()
        s["indicator_id"] = "QVA_" + ("TOTAL" if act == "_T" else act) + "_" + s["PRICE_BASE"].map(price)
        out.append(s.rename(columns={act: "value"}))

    # Demanda: componentes del gasto (tabla T0102)
    #  Se filtra por sector institucional para no mezclar series:
    #  S1 = economía total, S1M = hogares e ISFLH, S13 = gobierno.
    dem = d[(d["TABLE_IDENTIFIER"] == "T0102")
            & d["TRANSACTION"].isin(["B1GQ", "P3", "P5", "P51G", "P6", "P7"])
            & d["INSTR_ASSET"].isin(["_Z"])].copy()
    dem = dem[~(dem["TRANSACTION"].isin(["P5", "P51G"]) & (dem["ACTIVITY"] != "_T"))]
    code = dem["TRANSACTION"].copy()
    code[(dem["TRANSACTION"] == "P3") & (dem["SECTOR"] == "S1M")] = "P3HH"
    code[(dem["TRANSACTION"] == "P3") & (dem["SECTOR"] == "S13")] = "P3GOV"
    dem["code"] = code
    dem = dem[dem["code"].isin(cfg["demand"]) & ((dem["SECTOR"] == "S1") | dem["code"].isin(["P3HH", "P3GOV"]))]
    dups = dem.duplicated(["code", "TIME_PERIOD", "PRICE_BASE"]).sum()
    if dups:
        raise ValueError(f"QNA demanda: {dups} filas ambiguas tras filtrar por sector")
    dem = dem.assign(indicator_id="QDEM_" + dem["code"] + "_" + dem["PRICE_BASE"].map(price))
    out.append(dem[["TIME_PERIOD", "PRICE_BASE", "value", "indicator_id"]])

    df = pd.concat(out, ignore_index=True)
    df["period"] = _period(df["TIME_PERIOD"], "Q")
    df = df.assign(country_iso3="COL", freq="Q", source_id="OECD")
    return df[COLUMNS]


def oecd_confidence(path: Path, measures: dict) -> pd.DataFrame:
    d = pd.read_csv(path, low_memory=False)
    d = d[d["MEASURE"].isin(measures)]
    d = d.drop_duplicates(["REF_AREA", "MEASURE", "TIME_PERIOD"])
    d["indicator_id"] = d["MEASURE"].map(lambda m: measures[m]["id"])
    d["value"] = pd.to_numeric(d["OBS_VALUE"], errors="coerce")
    d["period"] = _period(d["TIME_PERIOD"], "M")
    d = d.rename(columns={"REF_AREA": "country_iso3"}).assign(freq="M", source_id="OECD")
    return d[COLUMNS]


def trm(path: Path) -> pd.DataFrame:
    """TRM: un registro por vigencia; se expande a cada día de vigencia."""
    d = pd.DataFrame(json.loads(path.read_text()))
    d["desde"] = pd.to_datetime(d["vigenciadesde"]).dt.normalize()
    d["hasta"] = pd.to_datetime(d["vigenciahasta"]).dt.normalize()
    d["value"] = pd.to_numeric(d["valor"], errors="coerce")
    rows = [(day, v) for a, b, v in d[["desde", "hasta", "value"]].itertuples(index=False)
            for day in pd.date_range(a, max(a, b), freq="D")]
    df = pd.DataFrame(rows, columns=["period", "value"]).drop_duplicates("period", keep="last")
    df = df.assign(indicator_id="TRM", country_iso3="COL", freq="D", source_id="DATOSGOV")
    return df[COLUMNS]


# --------------------------------------------------------------- calidad
def imf_weo(path: Path, indicators: dict, countries: set) -> pd.DataFrame:
    """FMI WEO (SDMX-CSV 2.1). Además de los valores emite WEO_LAST_ACTUAL: el último año observado
    por país según el FMI; los años posteriores son proyecciones."""
    df = pd.read_csv(path, usecols=["COUNTRY", "INDICATOR", "FREQUENCY", "TIME_PERIOD", "OBS_VALUE",
                                    "LATEST_ACTUAL_ANNUAL_DATA", "PUBLICATION_DATE"], low_memory=False)
    df = df[df["COUNTRY"].isin(countries) & df["INDICATOR"].isin(indicators) & (df["FREQUENCY"] == "A")]
    if df.duplicated(["COUNTRY", "INDICATOR", "TIME_PERIOD"]).any():
        raise ValueError("FMI WEO: observaciones duplicadas por país/indicador/año")
    out = pd.DataFrame({
        "indicator_id": df["INDICATOR"].map(lambda c: indicators[c]["id"]), "country_iso3": df["COUNTRY"],
        "freq": "A", "period": _period(df["TIME_PERIOD"], "A"),
        "value": pd.to_numeric(df["OBS_VALUE"], errors="coerce"), "source_id": "IMF"})
    gdp = df[df["INDICATOR"] == "NGDP_RPCH"].drop_duplicates("COUNTRY")
    edition = pd.to_datetime(gdp["PUBLICATION_DATE"].str[:4] + "-01-01")
    last = pd.DataFrame({"indicator_id": "WEO_LAST_ACTUAL", "country_iso3": gdp["COUNTRY"], "freq": "A",
                         "period": edition, "value": pd.to_numeric(gdp["LATEST_ACTUAL_ANNUAL_DATA"], errors="coerce"),
                         "source_id": "IMF"})
    return pd.concat([out, last], ignore_index=True)[COLUMNS]


def quality_checks(df: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """Reglas de calidad de datos (DQ). Devuelve datos limpios + reporte."""
    report = {"rows_in": int(len(df))}
    nulls = df["value"].isna()
    report["null_values_dropped"] = int(nulls.sum())
    df = df[~nulls].copy()

    key = ["indicator_id", "country_iso3", "freq", "period"]
    dups = df.duplicated(key, keep="last")
    report["duplicates_dropped"] = int(dups.sum())
    df = df[~dups]

    # Rangos plausibles por tipo de indicador (reglas de negocio)
    rules = {
        "POLICY_RATE": (-1, 200), "CPI_YOY": (-30, 1e6), "GDP_GROWTH": (-40, 60),
        "FDI_GDP": (-50, 100), "TRM": (500, 10000), "CCI": (80, 120), "BCI": (80, 120),
    }
    flagged = {}
    for ind, (lo, hi) in rules.items():
        m = (df["indicator_id"] == ind) & ~df["value"].between(lo, hi)
        if m.any():
            flagged[ind] = int(m.sum())
    report["out_of_range_flagged"] = flagged

    fresh = df.groupby(["indicator_id", "country_iso3"])["period"].max()
    col = fresh.xs("COL", level="country_iso3") if "COL" in fresh.index.get_level_values(1) else fresh
    report["freshness_colombia"] = {k: v.date().isoformat() for k, v in col.items()}
    report["rows_out"] = int(len(df))
    report["indicators"] = int(df["indicator_id"].nunique())
    report["countries"] = int(df["country_iso3"].nunique())
    return df, report
