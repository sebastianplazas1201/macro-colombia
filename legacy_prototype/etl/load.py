"""LOAD - capa Gold (data warehouse SQLite, esquema estrella).

  * DDL versionado en /sql, aplicado en cada corrida (idempotente).
  * Dimensiones conformadas sembradas desde el catálogo de metadatos.
  * Carga incremental por UPSERT sobre la llave natural del hecho:
    re-ejecutar el pipeline no duplica datos y absorbe revisiones de las fuentes.
  * Transacción única: o carga todo o no carga nada.
"""
from __future__ import annotations

import json
import logging
import sqlite3
from pathlib import Path

import pandas as pd

log = logging.getLogger("etl.load")

SECTORS = [  # code, name, group, order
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
MONTHS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"]


class Warehouse:
    def __init__(self, db_path: Path, sql_dir: Path):
        self.con = sqlite3.connect(db_path)
        self.sql_dir = sql_dir

    def apply_ddl(self):
        for f in sorted(self.sql_dir.glob("*.sql")):
            self.con.executescript(f.read_text())
        log.info("DDL aplicado (%d scripts)", len(list(self.sql_dir.glob('*.sql'))))

    def load_dimensions(self, cat: dict, indicators: list[dict], periods: pd.Series):
        c = self.con
        c.executemany("INSERT OR REPLACE INTO dim_source VALUES (?,?,?,?)",
                      [(k, v["name"], v["url"], v["license"]) for k, v in cat["sources"].items()])
        c.executemany("INSERT OR REPLACE INTO dim_country VALUES (?,?,?,?,?,?)",
                      [(x["iso3"], x["iso2"], x["name"], x["region"], x["currency"], int(x.get("focus", False)))
                       for x in cat["countries"]])
        c.executemany("INSERT OR REPLACE INTO dim_indicator VALUES (?,?,?,?,?,?,?)",
                      [(i["id"], i["name"], i["unit"], i["topic"], i["freq"], i["source"], i.get("code"))
                       for i in indicators])
        c.executemany("INSERT OR REPLACE INTO dim_sector VALUES (?,?,?,?)", SECTORS)
        days = pd.date_range(periods.min(), periods.max(), freq="D")
        c.executemany("INSERT OR IGNORE INTO dim_date VALUES (?,?,?,?,?,?,?,?)", [
            (int(d.strftime("%Y%m%d")), d.date().isoformat(), d.year, d.quarter, d.month,
             MONTHS[d.month - 1], d.strftime("%Y-%m"), f"{d.year}-T{d.quarter}") for d in days])

    def upsert_facts(self, df: pd.DataFrame, run_id: str) -> tuple[int, int]:
        df = df.copy()
        df["period"] = pd.to_datetime(df["period"]).dt.date.astype(str)
        df["date_key"] = df["period"].str.replace("-", "").astype(int)
        df["run_id"] = run_id
        before = self.con.execute("SELECT COUNT(*) FROM fact_observation").fetchone()[0]
        rows = df[["indicator_id", "country_iso3", "freq", "period", "date_key", "value", "source_id", "run_id"]]
        cur = self.con.executemany("""
            INSERT INTO fact_observation VALUES (?,?,?,?,?,?,?,?)
            ON CONFLICT(indicator_id, country_iso3, freq, period)
            DO UPDATE SET value=excluded.value, run_id=excluded.run_id
            WHERE fact_observation.value <> excluded.value""",
            rows.itertuples(index=False, name=None))
        after = self.con.execute("SELECT COUNT(*) FROM fact_observation").fetchone()[0]
        inserted = after - before
        updated = max(cur.rowcount - inserted, 0)
        return inserted, updated

    def log_run(self, run_id, started, finished, status, rows, ins, upd, dq: dict):
        self.con.execute("INSERT OR REPLACE INTO etl_run_log VALUES (?,?,?,?,?,?,?,?)",
                         (run_id, started, finished, status, rows, ins, upd, json.dumps(dq, ensure_ascii=False)))

    def commit(self):
        self.con.commit()

    def query(self, sql: str) -> pd.DataFrame:
        return pd.read_sql_query(sql, self.con)
