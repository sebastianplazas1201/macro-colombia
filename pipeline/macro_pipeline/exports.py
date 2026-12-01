"""EXPORT - capa de consumo.

  1. Excel ejecutivo con gráficos nativos (xlsxwriter).
  2. Paquete Power BI: modelo estrella en CSV + Power Query (M) + medidas DAX.
  3. JSON compacto para el dashboard web.
"""
from __future__ import annotations

import json
import logging
import shutil
from datetime import date
from pathlib import Path

import pandas as pd

log = logging.getLogger("etl.export")

NAVY, TEAL, GREY = "#1F3A5F", "#2A9D8F", "#6B7280"


def _round(df: pd.DataFrame, n=3) -> pd.DataFrame:
    return df.round({c: n for c in df.select_dtypes("float").columns})


def gather(con) -> dict[str, pd.DataFrame]:
    con.execute("SET search_path = 'analytics,marts,meta'")

    def q(sql):  # fechas como texto ISO para que filtros y gráficos sean uniformes
        df = con.execute(sql).df()
        for c in df.columns:
            if pd.api.types.is_datetime64_any_dtype(df[c]) or (len(df) and isinstance(df[c].iloc[0], date)):
                df[c] = df[c].astype(str).str[:10] if c != "extracted_at" else df[c].astype(str)
        return df
    return {
        "gdp_region": q("SELECT * FROM v_gdp_region ORDER BY year, rank_gdp"),
        "monetary": q("SELECT * FROM v_monetary ORDER BY country_iso3, period"),
        "fdi": q("SELECT * FROM v_fdi ORDER BY year, rank_fdi"),
        "fx": q("SELECT * FROM v_fx ORDER BY country_iso3, period"),
        "trm_monthly": q("SELECT * FROM v_trm_monthly ORDER BY period"),
        "sector_q": q("SELECT * FROM v_sector_quarterly ORDER BY period, sort_order"),
        "demand_q": q("SELECT * FROM v_demand_quarterly ORDER BY period, component"),
        "confidence": q("SELECT * FROM v_confidence ORDER BY country_iso3, period"),
        "annual_wide": q("SELECT * FROM v_annual_wide ORDER BY country_iso3, year"),
        "kpi": q("SELECT * FROM v_kpi_latest ORDER BY topic, indicator_id"),
        "dim_indicator": q("SELECT * FROM dim_indicator"),
        "dim_country": q("SELECT * FROM dim_country"),
        "dim_source": q("SELECT source_id, source_name, url, license FROM meta.source"),
        "dim_sector": q("SELECT * FROM dim_sector"),
        "runs": q("SELECT release_id, dataset_id, source_id, extracted_at, status, rows, rows_new, rows_revised, "
                  "sha256, url FROM source_release ORDER BY extracted_at DESC"),
    }


# =============================================================== EXCEL
def excel(d: dict, out: Path):
    out.parent.mkdir(parents=True, exist_ok=True)
    with pd.ExcelWriter(out, engine="xlsxwriter") as xw:
        wb = xw.book
        h1 = wb.add_format({"bold": True, "font_size": 18, "font_color": NAVY})
        h2 = wb.add_format({"bold": True, "font_size": 11, "font_color": GREY})
        hdr = wb.add_format({"bold": True, "bg_color": NAVY, "font_color": "white", "border": 1, "text_wrap": True})
        link = wb.add_format({"font_color": TEAL, "underline": 1})

        def table(df, sheet, title, sub, startrow=3, widths=14):
            df = _round(df)
            df.to_excel(xw, sheet_name=sheet, startrow=startrow, index=False)
            ws = xw.sheets[sheet]
            ws.write(0, 0, title, h1)
            ws.write(1, 0, sub, h2)
            for j, c in enumerate(df.columns):
                ws.write(startrow, j, c, hdr)
            ws.set_column(0, len(df.columns) - 1, widths)
            ws.freeze_panes(startrow + 1, 0)
            ws.autofilter(startrow, 0, startrow + len(df), len(df.columns) - 1)
            return ws

        def line_chart(ws, sheet, df, x_col, y_cols, anchor, title, y_title, startrow=3, kind="line"):
            ch = wb.add_chart({"type": kind})
            n = len(df)
            xi = df.columns.get_loc(x_col)
            for k, c in enumerate(y_cols):
                yi = df.columns.get_loc(c)
                ch.add_series({"name": [sheet, startrow, yi],
                               "categories": [sheet, startrow + 1, xi, startrow + n, xi],
                               "values": [sheet, startrow + 1, yi, startrow + n, yi],
                               "line": {"width": 2}})
            ch.set_title({"name": title, "name_font": {"size": 12, "color": NAVY}})
            ch.set_y_axis({"name": y_title, "major_gridlines": {"visible": True, "line": {"color": "#E5E7EB"}}})
            ch.set_legend({"position": "bottom"})
            ch.set_size({"width": 760, "height": 360})
            ws.insert_chart(anchor, ch)

        # --- Portada
        ws = wb.add_worksheet("Inicio")
        ws.hide_gridlines(2)
        ws.set_column(0, 0, 4); ws.set_column(1, 1, 38); ws.set_column(2, 2, 80)
        ws.write(1, 1, "Panorama Macroeconómico: Colombia vs. Suramérica", h1)
        ws.write(2, 1, f"Corte de datos: {date.today().isoformat()} · Fuentes: Banco Mundial, BIS, OCDE (DANE), datos.gov.co", h2)
        sheets = [
            ("KPIs", "Últimos datos de Colombia por indicador"),
            ("PIB_Region", "Colombia vs. Suramérica: tamaño, ranking, crecimiento, PIB per cápita"),
            ("Politica_Monetaria", "Tasa BanRep vs. inflación, tasa real, meta 3% ± 1"),
            ("Region_Monetaria", "Tasas de política e inflación de la región (BIS)"),
            ("IED", "Inversión extranjera directa por país"),
            ("Tasa_Cambio", "Variación cambiaria por país vs. USD"),
            ("TRM", "TRM mensual (promedio, mín, máx, cierre)"),
            ("Sectores_PIB", "Valor agregado por rama: participación, crecimiento y contribución"),
            ("Oferta_Demanda", "Componentes del gasto: crecimiento y contribución al PIB"),
            ("Confianza", "Confianza del consumidor y empresarial (OCDE)"),
            ("Diccionario", "Catálogo de indicadores y fuentes"),
            ("Linaje_ETL", "Historial de corridas del pipeline"),
        ]
        ws.write(4, 1, "Hoja", hdr); ws.write(4, 2, "Contenido", hdr)
        for i, (s, desc) in enumerate(sheets, start=5):
            ws.write_url(i, 1, f"internal:'{s}'!A1", link, s)
            ws.write(i, 2, desc)

        table(d["kpi"], "KPIs", "Indicadores clave - Colombia", "Último período disponible por indicador", widths=22)

        # --- PIB región (pivot)
        g = d["gdp_region"]
        piv = g.pivot_table(index="year", columns="country_name", values="gdp_growth").reset_index()
        ws = table(piv, "PIB_Region", "Crecimiento real del PIB (%) - Suramérica", "Fuente: Banco Mundial (WDI)")
        line_chart(ws, "PIB_Region", piv, "year", [c for c in ["Colombia", "Brasil", "Chile", "Perú", "Argentina"] if c in piv],
                   "B32", "Crecimiento del PIB real", "%")
        last = g[g["year"] == g["year"].max()][["country_name", "gdp_usd", "share_sa_gdp", "gdp_growth", "gdp_pc_ppp",
                                                 "rank_gdp", "rank_gdp_pc_ppp"]]
        last = last.assign(gdp_usd=last["gdp_usd"] / 1e9).rename(columns={"gdp_usd": "gdp_usd_bn"})
        start = len(piv) + 6
        _round(last).to_excel(xw, sheet_name="PIB_Region", startrow=start, startcol=len(piv.columns) + 1, index=False)
        ws.write(start - 1, len(piv.columns) + 1, f"Ranking {int(g['year'].max())}", h2)

        # --- Política monetaria Colombia
        m = d["monetary"]
        col = m[m["country_iso3"] == "COL"][["period", "policy_rate", "cpi_yoy", "real_rate_expost",
                                              "target", "target_low", "target_high", "cpi_mom", "policy_change_pp"]]
        ws = table(col, "Politica_Monetaria", "Política monetaria vs. inflación - Colombia",
                   "Tasa de intervención BanRep (fin de mes) vs. IPC anual · Fuente: BIS")
        line_chart(ws, "Politica_Monetaria", col, "period", ["policy_rate", "cpi_yoy", "target", "target_high"],
                   "L5", "Tasa BanRep vs. inflación anual", "%")

        rp = m.pivot_table(index="period", columns="country_name", values="real_rate_expost").reset_index()
        ws = table(rp, "Region_Monetaria", "Tasa real ex-post por país (política − inflación)", "Fuente: BIS")
        line_chart(ws, "Region_Monetaria", rp, "period", [c for c in rp.columns if c != "period"], "J5",
                   "Tasa real ex-post", "pp")

        f = d["fdi"].pivot_table(index="year", columns="country_name", values="fdi_usd").reset_index()
        f.iloc[:, 1:] = f.iloc[:, 1:] / 1e9
        ws = table(f, "IED", "Inversión extranjera directa neta (USD miles de millones)", "Fuente: Banco Mundial")
        line_chart(ws, "IED", f, "year", [c for c in ["Colombia", "Chile", "Perú", "Argentina"] if c in f],
                   "B32", "IED neta - entradas", "USD mm", kind="column")

        fx = d["fx"].pivot_table(index="period", columns="country_name", values="idx_2020").reset_index()
        fx = fx[fx["period"] >= "2018-01-01"]
        ws = table(fx, "Tasa_Cambio", "Índice de tasa de cambio vs USD (ene-2020 = 100; >100 = depreciación)", "Fuente: BIS")
        line_chart(ws, "Tasa_Cambio", fx, "period", [c for c in ["Colombia", "Brasil", "Chile", "Perú", "México"] if c in fx],
                   "J5", "Tasa de cambio (base ene-2020=100)", "índice")

        trm = d["trm_monthly"]
        ws = table(trm, "TRM", "TRM mensual COP/USD", "Fuente: Superfinanciera vía datos.gov.co")
        line_chart(ws, "TRM", trm, "period", ["trm_avg"], "H5", "TRM promedio mensual", "COP por USD")

        s = d["sector_q"]
        s_last = s[s["period"] == s["period"].max()][["sector_name", "sector_group", "share_gdp_nom", "growth_yoy", "contrib_pp"]]
        ws = table(s_last, "Sectores_PIB", f"PIB por ramas - {s['period'].max()[:7]}",
                   "Participación nominal, crecimiento real anual y contribución (pp) · Fuente: DANE vía OCDE", widths=20)
        ch = wb.add_chart({"type": "bar"})
        n = len(s_last)
        ch.add_series({"name": "Contribución (pp)", "categories": ["Sectores_PIB", 4, 0, 3 + n, 0],
                       "values": ["Sectores_PIB", 4, 4, 3 + n, 4], "fill": {"color": TEAL}})
        ch.set_title({"name": "Contribución al crecimiento anual del PIB (pp)"}); ch.set_legend({"none": True})
        ch.set_size({"width": 700, "height": 420})
        ws.insert_chart("H4", ch)
        sg = s.pivot_table(index="period", columns="sector_name", values="growth_yoy").reset_index()
        _round(sg).to_excel(xw, sheet_name="Sectores_PIB", startrow=n + 8, index=False)
        ws.write(n + 7, 0, "Serie histórica: crecimiento real anual por rama (%)", h2)

        dm = d["demand_q"].pivot_table(index="period", columns="component_name", values="contrib_pp").reset_index()
        ws = table(dm, "Oferta_Demanda", "Contribución al crecimiento anual del PIB por componente (pp)",
                   "Importaciones con signo negativo · Fuente: DANE vía OCDE", widths=18)
        ch = wb.add_chart({"type": "column", "subtype": "stacked"})
        n = len(dm)
        for name in ["Consumo de los hogares", "Consumo del gobierno", "Formación bruta de capital fijo", "Exportaciones", "Importaciones"]:
            if name in dm:
                j = dm.columns.get_loc(name)
                ch.add_series({"name": ["Oferta_Demanda", 3, j], "categories": ["Oferta_Demanda", max(4, n - 20), 0, 3 + n, 0],
                               "values": ["Oferta_Demanda", max(4, n - 20), j, 3 + n, j]})
        if "PIB" in dm:
            j = dm.columns.get_loc("PIB")
            ln = wb.add_chart({"type": "line"})
            ln.add_series({"name": "PIB", "categories": ["Oferta_Demanda", max(4, n - 20), 0, 3 + n, 0],
                           "values": ["Oferta_Demanda", max(4, n - 20), j, 3 + n, j],
                           "line": {"color": "black", "width": 2.5}})
            ch.combine(ln)
        ch.set_title({"name": "Descomposición del crecimiento (últimos 5 años)"})
        ch.set_legend({"position": "bottom"}); ch.set_size({"width": 820, "height": 420})
        ws.insert_chart("I5", ch)

        cf = d["confidence"].pivot_table(index="period", columns="country_name", values="cci").reset_index()
        ws = table(cf, "Confianza", "Índice de confianza del consumidor (OCDE, 100 = promedio de largo plazo)", "Fuente: OCDE")
        line_chart(ws, "Confianza", cf, "period", [c for c in cf.columns if c != "period"], "G5",
                   "Confianza del consumidor", "índice")

        dic = d["dim_indicator"].merge(d["dim_source"], on="source_id", how="left")
        table(dic, "Diccionario", "Diccionario de datos", "Cada indicador con su fuente y código original", widths=24)
        table(d["runs"], "Linaje_ETL", "Linaje y auditoría del pipeline", "Una fila por corrida", widths=24)
    log.info("Excel -> %s", out)


# =========================================================== POWER BI
M_TEMPLATE = """// Power Query (M) - pegar en Editor Avanzado. Cambiar la ruta de la carpeta.
let
    Carpeta = "C:\\\\MacroColombia\\\\powerbi\\\\",
    Leer = (archivo as text) as table =>
        let
            Src = Csv.Document(File.Contents(Carpeta & archivo), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv]),
            Hdr = Table.PromoteHeaders(Src, [PromoteAllScalars=true])
        in Hdr,
    fact_observation = Table.TransformColumnTypes(Leer("fact_observation.csv"),
        {{"period", type date}, {"date_key", Int64.Type}, {"value", type number}})
in
    fact_observation
"""

DAX = r"""// ===================== Medidas DAX - Modelo Macro Colombia =====================
// Tabla de hechos: fact_observation  |  Dims: dim_country, dim_indicator, dim_date, dim_sector
Valor := SUM ( fact_observation[value] )

Valor Último :=
VAR UltimaFecha = CALCULATE ( MAX ( fact_observation[period] ) )
RETURN CALCULATE ( [Valor], fact_observation[period] = UltimaFecha )

Valor Año Anterior := CALCULATE ( [Valor], DATEADD ( dim_date[date], -1, YEAR ) )
Var % a/a := DIVIDE ( [Valor] - [Valor Año Anterior], [Valor Año Anterior] )

Tasa BanRep := CALCULATE ( [Valor], dim_indicator[indicator_id] = "POLICY_RATE", dim_country[country_iso3] = "COL" )
Inflación a/a := CALCULATE ( [Valor], dim_indicator[indicator_id] = "CPI_YOY" )
Tasa Real ex-post := CALCULATE ( [Valor], dim_indicator[indicator_id] = "POLICY_RATE" ) - [Inflación a/a]
Meta Inflación := 3
Brecha vs Meta := [Inflación a/a] - [Meta Inflación]

PIB USD := CALCULATE ( [Valor], dim_indicator[indicator_id] = "GDP_USD" )
Participación PIB Suramérica :=
DIVIDE ( [PIB USD],
         CALCULATE ( [PIB USD], ALL ( dim_country ), dim_country[region] = "Suramérica" ) )
Ranking PIB :=
RANKX ( FILTER ( ALL ( dim_country ), dim_country[region] = "Suramérica" ), [PIB USD], , DESC )
Brecha Crecimiento vs Región :=
CALCULATE ( [Valor], dim_indicator[indicator_id] = "GDP_GROWTH" )
  - CALCULATE ( AVERAGEX ( FILTER ( ALL ( dim_country ), dim_country[region] = "Suramérica" ),
                CALCULATE ( [Valor], dim_indicator[indicator_id] = "GDP_GROWTH" ) ) )

IED USD mm := DIVIDE ( CALCULATE ( [Valor], dim_indicator[indicator_id] = "FDI_USD" ), 1e9 )
TRM Promedio := CALCULATE ( AVERAGE ( fact_observation[value] ), dim_indicator[indicator_id] = "TRM" )
Confianza Consumidor := CALCULATE ( [Valor], dim_indicator[indicator_id] = "CCI" )
"""

PBI_README = """# Paquete Power BI - Macro Colombia

## Cargar el modelo (5 minutos)
1. Copie esta carpeta a su PC (p. ej. `C:\\MacroColombia\\powerbi\\`).
2. Power BI Desktop → Obtener datos → Texto/CSV → cargue los archivos `dim_*.csv` y `fact_observation.csv`
   (o use `power_query.m` y ajuste la variable `Carpeta`).
3. Vista Modelo → relaciones (cardinalidad 1:*, dirección simple):
   - `fact_observation[indicator_id]` → `dim_indicator[indicator_id]`
   - `fact_observation[country_iso3]` → `dim_country[country_iso3]`
   - `fact_observation[date_key]`     → `dim_date[date_key]`
4. Marque `dim_date` como tabla de fechas (columna `date`).
5. Cree las medidas de `measures.dax`.
6. Las tablas `gold_*.csv` son vistas ya calculadas (contribuciones, tasas reales, rankings) para
   visuales rápidos sin DAX adicional.

## Páginas sugeridas
| Página | Visuales |
|---|---|
| Resumen | Tarjetas KPI (PIB, inflación, tasa BanRep, TRM, IED, confianza) + mini tendencias |
| Colombia vs Región | Barras PIB USD por país, dispersión crecimiento vs PIB pc PPA, ranking |
| Política monetaria | Líneas tasa BanRep vs IPC con banda meta 2-4%, tasa real por país |
| Sector externo | IED por país (columnas), índice cambiario base 2020 |
| Sectores | Barras de contribución por rama, mapa de calor crecimiento rama × trimestre |
| Oferta y demanda | Columnas apiladas de contribuciones + línea PIB |
| Consumidor | Línea confianza consumidor vs empresarial |

Actualización: ejecutar `python3 run_pipeline.py` y luego "Actualizar" en Power BI.
"""


def powerbi(d: dict, con, out: Path):
    out.mkdir(parents=True, exist_ok=True)
    for t in ["dim_country", "dim_indicator", "dim_sector", "dim_date", "source_release"]:
        con.execute(f"SELECT * FROM marts.{t}").df().to_csv(out / f"{t}.csv", index=False)
    d["dim_source"].to_csv(out / "dim_source.csv", index=False)
    con.execute("SELECT * FROM marts.fact_observation").df().to_csv(out / "fact_observation.csv", index=False)
    for k in ["gdp_region", "monetary", "fdi", "fx", "trm_monthly", "sector_q", "demand_q", "confidence"]:
        _round(d[k], 4).to_csv(out / f"gold_{k}.csv", index=False)
    (out / "measures.dax").write_text(DAX)
    (out / "power_query.m").write_text(M_TEMPLATE)
    (out / "README.md").write_text(PBI_README)
    log.info("Power BI -> %s", out)


# ========================================================== DASHBOARD
def dashboard_json(d: dict, out: Path):
    def recs(df, cols):
        return _round(df[cols], 3).where(df[cols].notna(), None).values.tolist()

    m, g, fx = d["monetary"], d["gdp_region"], d["fx"]
    s, dm = d["sector_q"], d["demand_q"]
    payload = {
        "cut": date.today().isoformat(),
        "countries": d["dim_country"][["country_iso3", "country_name", "region"]].values.tolist(),
        "gdp": recs(g, ["country_iso3", "year", "gdp_usd", "gdp_growth", "gdp_pc_ppp", "share_sa_gdp",
                        "rank_gdp", "inflation", "unemployment"]),
        "monetary": recs(m[m["period"] >= "2010-01-01"], ["country_iso3", "period", "policy_rate", "cpi_yoy",
                                                          "real_rate_expost", "cpi_mom"]),
        "fdi": recs(d["fdi"], ["country_iso3", "year", "fdi_usd", "fdi_gdp"]),
        "fx": recs(fx[fx["period"] >= "2015-01-01"], ["country_iso3", "period", "fx_usd", "chg_yoy", "idx_2020"]),
        "trm": recs(d["trm_monthly"], ["period", "trm_avg", "trm_min", "trm_max", "trm_close"]),
        "sector": recs(s[s["period"] >= "2015-01-01"], ["sector_code", "sector_name", "sector_group", "period",
                                                        "share_gdp_nom", "growth_yoy", "contrib_pp", "gdp_growth_yoy"]),
        "demand": recs(dm[dm["period"] >= "2015-01-01"], ["component", "component_name", "period",
                                                          "share_gdp_nom", "growth_yoy", "contrib_pp"]),
        "confidence": recs(d["confidence"][d["confidence"]["period"] >= "2010-01-01"],
                           ["country_iso3", "period", "cci", "bci"]),
        "annual_col": recs(d["annual_wide"][d["annual_wide"]["country_iso3"] == "COL"],
                           ["year", "dem_hh", "dem_gov", "dem_inv", "dem_exp", "dem_imp", "va_agr", "va_ind", "va_serv"]),
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    log.info("Dashboard JSON -> %s (%.0f KB)", out, out.stat().st_size / 1024)


def dashboard_datasets(d: dict, out: Path):
    """CSVs compactos que alimentan el dashboard publicado (un archivo por dataset)."""
    out.mkdir(parents=True, exist_ok=True)
    g = d["gdp_region"].assign(gdp_usd_bn=lambda x: x["gdp_usd"] / 1e9)
    f = d["fdi"].assign(fdi_usd_bn=lambda x: x["fdi_usd"] / 1e9)
    m, fx, s, dm, cf = d["monetary"], d["fx"], d["sector_q"], d["demand_q"], d["confidence"]
    sets = {
        "gdp_region": g[["country_iso3", "country_name", "year", "gdp_usd_bn", "gdp_growth", "gdp_pc_ppp",
                         "share_sa_gdp", "rank_gdp", "sa_avg_growth"]],
        "monetary": m[m["period"] >= "2010-01-01"][["country_iso3", "country_name", "period", "policy_rate",
                                                     "cpi_yoy", "real_rate_expost", "cpi_mom"]],
        "fdi": f[["country_iso3", "country_name", "year", "fdi_usd_bn", "fdi_gdp"]],
        "fx": fx[fx["period"] >= "2015-01-01"][["country_iso3", "country_name", "period", "fx_usd", "chg_yoy", "idx_2020"]],
        "trm": d["trm_monthly"][d["trm_monthly"]["period"] >= "2010-01-01"],
        "sector": s[(s["period"] >= "2015-01-01") & (s["sector_code"] != "TOTAL")][
            ["sector_code", "sector_name", "sector_group", "period", "share_gdp_nom", "growth_yoy", "contrib_pp",
             "gdp_growth_yoy"]],
        "demand": dm[dm["period"] >= "2015-01-01"][["component", "component_name", "period", "share_gdp_nom",
                                                    "growth_yoy", "contrib_pp"]],
        "confidence": cf[cf["period"] >= "2010-01-01"],
    }
    for k, df in sets.items():
        _round(df, 3).to_csv(out / f"{k}.csv", index=False)
    log.info("Datasets dashboard -> %s (%d archivos)", out, len(sets))


def run_all(con, out_dir: Path) -> dict:
    """Genera Excel y paquete Power BI desde el snapshot publicado."""
    d = gather(con)
    xlsx = out_dir / "excel" / "Macro_Colombia.xlsx"
    excel(d, xlsx)
    powerbi(d, con, out_dir / "powerbi")
    return {"excel": str(xlsx), "powerbi": str(out_dir / "powerbi")}
