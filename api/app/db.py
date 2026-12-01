"""Acceso de solo lectura al snapshot publicado (data/serving/macro_serving.duckdb).

La API nunca lee el warehouse de trabajo: solo el snapshot que pasó todos los checks.
Cada consulta abre una conexión read-only. Así, cuando Dagster reemplaza el archivo
de forma atómica, la siguiente consulta ya ve la publicación nueva.
"""
from __future__ import annotations

import json
import math
import os
from contextlib import contextmanager
from datetime import date, datetime
from pathlib import Path

import duckdb

ROOT = Path(os.getenv("MACRO_ROOT", Path(__file__).resolve().parents[2]))
SERVING_PATH = Path(os.getenv("MACRO_SERVING", ROOT / "data" / "serving" / "macro_serving.duckdb"))
MANIFEST_PATH = SERVING_PATH.parent / "published.json"


@contextmanager
def conn():
    if not SERVING_PATH.exists():
        raise FileNotFoundError("Aún no hay una publicación. Ejecute el pipeline (make pipeline).")
    c = duckdb.connect(str(SERVING_PATH), read_only=True)
    try:
        c.execute("SET search_path = 'analytics,marts,meta'")
        yield c
    finally:
        c.close()


def _clean(v):
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    if isinstance(v, datetime):
        return v.isoformat()
    if isinstance(v, date):
        return v.isoformat()
    return v


def rows(sql: str, params: list | None = None) -> list[dict]:
    with conn() as c:
        cur = c.execute(sql, params or [])
        cols = [d[0] for d in cur.description]
        return [{k: _clean(v) for k, v in zip(cols, r)} for r in cur.fetchall()]


def manifest() -> dict:
    return json.loads(MANIFEST_PATH.read_text()) if MANIFEST_PATH.exists() else {}
