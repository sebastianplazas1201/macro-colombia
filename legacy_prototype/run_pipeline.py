#!/usr/bin/env python3
"""Orquestador del pipeline Macro Colombia (Bronze -> Silver -> Gold -> Exports).

Uso:
    python3 run_pipeline.py              # corrida incremental (usa crudo del día si existe)
    python3 run_pipeline.py --refresh    # fuerza re-descarga de todas las fuentes
    python3 run_pipeline.py --skip-export
"""
from __future__ import annotations

import argparse
import json
import logging
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import yaml

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from etl import transform as T  # noqa: E402
from etl.extract import Extractor  # noqa: E402
from etl.load import Warehouse  # noqa: E402

QNA_NAMES = {"REAL": "volumen encadenado, miles de millones COP", "NOM": "precios corrientes, miles de millones COP"}


def build_indicator_registry(cat: dict) -> list[dict]:
    reg = [dict(i, freq="A", source="WB") for i in cat["wb_indicators"]]
    reg += [dict(id=s["id"], name=s["name"], unit=s["unit"], topic=s["topic"], freq="M",
                 source="BIS", code=s["flow"]) for s in cat["bis_series"]]
    q = cat["oecd_qna"]
    for code, name in list(q["activities"].items()) + [("TOTAL", "Valor agregado total")]:
        for p, desc in QNA_NAMES.items():
            reg.append(dict(id=f"QVA_{code}_{p}", name=f"VA {name} ({desc})", unit="COP mm",
                            topic="Sectores", freq="Q", source="OECD", code=f"B1G.{code}"))
    for code, name in q["demand"].items():
        for p, desc in QNA_NAMES.items():
            reg.append(dict(id=f"QDEM_{code}_{p}", name=f"{name} ({desc})", unit="COP mm",
                            topic="Demanda", freq="Q", source="OECD", code=code))
    for code, m in cat["oecd_confidence"]["measures"].items():
        reg.append(dict(id=m["id"], name=m["name"], unit=m["unit"], topic="Confianza",
                        freq="M", source="OECD", code=code))
    reg.append(dict(id="TRM", name="Tasa Representativa del Mercado (COP/USD, diaria)", unit="COP",
                    topic="Tasa de cambio", freq="D", source="DATOSGOV", code="32sa-8pi3"))
    return reg


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true")
    ap.add_argument("--skip-export", action="store_true")
    args = ap.parse_args()

    (ROOT / "logs").mkdir(exist_ok=True)
    run_id = datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-5s %(name)-14s %(message)s",
                        handlers=[logging.StreamHandler(), logging.FileHandler(ROOT / "logs" / f"{run_id}.log")])
    log = logging.getLogger("etl.pipeline")
    started = datetime.now(timezone.utc).isoformat(timespec="seconds")
    cat = yaml.safe_load((ROOT / "config" / "catalog.yml").read_text())
    countries = cat["countries"]
    iso3 = [c["iso3"] for c in countries]
    iso2_map = {c["iso2"]: c["iso3"] for c in countries if c["iso3"] != "LCN"}
    p = cat["project"]

    log.info("=== RUN %s | EXTRACT (bronze) ===", run_id)
    ex = Extractor(ROOT / "data" / "bronze", refresh=args.refresh)
    frames, failures = [], []

    def safe(label, fn):
        try:
            frames.append(fn())
        except Exception as e:  # una fuente caída no tumba el pipeline completo
            log.error("FALLÓ %s: %s", label, e)
            failures.append({"dataset": label, "error": str(e)[:300]})

    for ind in cat["wb_indicators"]:
        safe(ind["code"], lambda ind=ind: T.world_bank(ex.world_bank(ind["code"], iso3, p["start_year"]), ind["id"]))
    areas = "+".join(iso2_map)
    for s in cat["bis_series"]:
        safe(s["id"], lambda s=s: T.bis(ex.bis(s["flow"], s["key"].format(areas=areas), p["start_month"], s["id"]),
                                        s["id"], iso2_map))
    q = cat["oecd_qna"]
    safe("OECD_QNA", lambda: T.oecd_qna(ex.oecd(q["flow"], q["key"], p["start_quarter"], "QNA_COL"), q))
    cc = cat["oecd_confidence"]
    safe("OECD_CONF", lambda: T.oecd_confidence(ex.oecd(cc["flow"], cc["key"], p["start_month"], "CONFIDENCE"),
                                                cc["measures"]))
    safe("TRM", lambda: T.trm(ex.trm()))

    log.info("=== TRANSFORM (silver) + DATA QUALITY ===")
    raw = pd.concat([f for f in frames if len(f)], ignore_index=True)
    raw = raw[raw["country_iso3"].isin(iso3)]
    clean, dq = T.quality_checks(raw)
    dq["source_failures"] = failures
    silver = ROOT / "data" / "silver"
    silver.mkdir(parents=True, exist_ok=True)
    clean.to_csv(silver / "observations.csv", index=False)
    (silver / "dq_report.json").write_text(json.dumps(dq, indent=2, ensure_ascii=False))
    log.info("DQ: %s filas válidas | %s nulos | %s duplicados | fuera de rango: %s",
             dq["rows_out"], dq["null_values_dropped"], dq["duplicates_dropped"], dq["out_of_range_flagged"])

    log.info("=== LOAD (gold warehouse) ===")
    (ROOT / "warehouse").mkdir(exist_ok=True)
    wh = Warehouse(ROOT / "warehouse" / "macro_colombia.db", ROOT / "sql")
    wh.apply_ddl()
    wh.load_dimensions(cat, build_indicator_registry(cat), pd.to_datetime(clean["period"]))
    ins, upd = wh.upsert_facts(clean, run_id)
    # Reconciliación contable (identidades de cuentas nacionales, precios corrientes)
    rec = wh.query("""
        WITH n AS (SELECT period,
            MAX(CASE WHEN indicator_id='QDEM_P3_NOM'    THEN value END) p3,
            MAX(CASE WHEN indicator_id='QDEM_P3HH_NOM'  THEN value END) hh,
            MAX(CASE WHEN indicator_id='QDEM_P3GOV_NOM' THEN value END) gov,
            MAX(CASE WHEN indicator_id='QDEM_B1GQ_NOM'  THEN value END) gdp,
            MAX(CASE WHEN indicator_id='QVA_TOTAL_NOM'  THEN value END) va,
            MAX(CASE WHEN indicator_id='QVA_D21X31_NOM' THEN value END) tax
          FROM fact_observation WHERE freq='Q' GROUP BY period)
        SELECT SUM(ABS(p3-hh-gov)/p3 > 0.01)  AS consumo_no_cuadra,
               SUM(ABS(gdp-va-tax)/gdp > 0.01) AS pib_oferta_no_cuadra,
               COUNT(*) AS trimestres FROM n""").iloc[0].to_dict()
    dq["reconciliation"] = {k: int(v or 0) for k, v in rec.items()}
    log.info("Reconciliación: %s", dq["reconciliation"])
    if rec["consumo_no_cuadra"] or rec["pib_oferta_no_cuadra"]:
        failures.append({"dataset": "RECONCILIACION", "error": str(dq["reconciliation"])})
    status = "OK" if not failures else "PARCIAL"
    wh.log_run(run_id, started, datetime.now(timezone.utc).isoformat(timespec="seconds"),
               status, len(clean), ins, upd, dq)
    wh.commit()
    log.info("Cargadas %d filas (%d nuevas, %d revisadas) -> estado %s", len(clean), ins, upd, status)

    if not args.skip_export:
        from etl import export
        log.info("=== EXPORT (Excel / Power BI / Dashboard) ===")
        export.run_all(wh, ROOT, cat)
    log.info("=== FIN %s ===", run_id)
    return 0 if status == "OK" else 2


if __name__ == "__main__":
    sys.exit(main())
