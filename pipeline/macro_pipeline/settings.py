"""Rutas y configuración central (12-factor: todo sobreescribible por variables de entorno)."""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

import yaml

ROOT = Path(os.getenv("MACRO_ROOT", Path(__file__).resolve().parents[2]))
DATA_DIR = Path(os.getenv("MACRO_DATA_DIR", ROOT / "data"))
BRONZE_DIR = DATA_DIR / "bronze"          # crudo inmutable por release
SILVER_DIR = DATA_DIR / "silver"          # parquet normalizado por release
RELEASES_DIR = DATA_DIR / "releases"      # registro de releases (jsonl por dataset)
WAREHOUSE_PATH = Path(os.getenv("MACRO_WAREHOUSE", DATA_DIR / "warehouse" / "macro.duckdb"))
SERVING_PATH = Path(os.getenv("MACRO_SERVING", DATA_DIR / "serving" / "macro_serving.duckdb"))
EXPORTS_DIR = DATA_DIR / "exports"
DBT_DIR = ROOT / "warehouse"
CATALOG_PATH = ROOT / "config" / "catalog.yml"

USER_AGENT = "macro-colombia-etl/1.0 (+open data pipeline)"


@lru_cache
def catalog() -> dict:
    return yaml.safe_load(CATALOG_PATH.read_text())


def ensure_dirs() -> None:
    for d in (BRONZE_DIR, SILVER_DIR, RELEASES_DIR, WAREHOUSE_PATH.parent, SERVING_PATH.parent, EXPORTS_DIR):
        d.mkdir(parents=True, exist_ok=True)
