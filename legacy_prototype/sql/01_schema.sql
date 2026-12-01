-- =====================================================================
--  Data Warehouse Macro Colombia - Modelo dimensional (esquema estrella)
--  Motor: SQLite (portable). Compatible con PostgreSQL / SQL Server
--  cambiando solo los tipos.
-- =====================================================================
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS dim_source (
    source_id   TEXT PRIMARY KEY,
    source_name TEXT NOT NULL,
    url         TEXT,
    license     TEXT
);

CREATE TABLE IF NOT EXISTS dim_country (
    country_iso3 TEXT PRIMARY KEY,
    country_iso2 TEXT,
    country_name TEXT NOT NULL,
    region       TEXT NOT NULL,
    currency     TEXT,
    is_focus     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS dim_indicator (
    indicator_id   TEXT PRIMARY KEY,
    indicator_name TEXT NOT NULL,
    unit           TEXT,
    topic          TEXT,
    freq           TEXT CHECK (freq IN ('A','Q','M','D')),
    source_id      TEXT REFERENCES dim_source(source_id),
    source_code    TEXT
);

CREATE TABLE IF NOT EXISTS dim_sector (
    sector_code  TEXT PRIMARY KEY,
    sector_name  TEXT NOT NULL,
    sector_group TEXT NOT NULL,           -- Primario / Secundario / Terciario / Ajuste
    sort_order   INTEGER
);

CREATE TABLE IF NOT EXISTS dim_date (
    date_key     INTEGER PRIMARY KEY,     -- YYYYMMDD
    date         TEXT NOT NULL UNIQUE,
    year         INTEGER, quarter INTEGER, month INTEGER,
    month_name   TEXT, year_month TEXT, year_quarter TEXT
);

-- Tabla de hechos única de grano fino: indicador x país x período
CREATE TABLE IF NOT EXISTS fact_observation (
    indicator_id TEXT NOT NULL REFERENCES dim_indicator(indicator_id),
    country_iso3 TEXT NOT NULL REFERENCES dim_country(country_iso3),
    freq         TEXT NOT NULL,
    period       TEXT NOT NULL,           -- ISO date, inicio del período
    date_key     INTEGER NOT NULL REFERENCES dim_date(date_key),
    value        REAL NOT NULL,
    source_id    TEXT NOT NULL REFERENCES dim_source(source_id),
    run_id       TEXT NOT NULL,
    PRIMARY KEY (indicator_id, country_iso3, freq, period)
);
CREATE INDEX IF NOT EXISTS ix_fact_country_period ON fact_observation(country_iso3, period);

-- Auditoría / observabilidad del pipeline
CREATE TABLE IF NOT EXISTS etl_run_log (
    run_id       TEXT PRIMARY KEY,
    started_at   TEXT, finished_at TEXT,
    status       TEXT, rows_loaded INTEGER,
    rows_inserted INTEGER, rows_updated INTEGER,
    dq_report    TEXT
);
