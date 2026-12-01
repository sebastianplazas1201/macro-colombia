# Panorama Macro Colombia: modelo de datos y dashboard

Pipeline ETL reproducible que extrae fuentes oficiales, las normaliza en un data warehouse
con esquema estrella y alimenta tres salidas: Excel ejecutivo, paquete Power BI y dashboard web.

## Arquitectura (medallion)

```
 FUENTES (API públicas)            BRONZE                SILVER                 GOLD                  CONSUMO
 ─────────────────────            ──────                ──────                 ────                  ───────
 Banco Mundial (WDI) ─┐                                                                         ┌─ Excel (12 hojas, gráficos nativos)
 BIS (SDMX)          ─┼─ extract ─► crudo inmutable ─► esquema canónico ─► SQLite estrella  ───┼─ Power BI (CSV + M + DAX)
 OCDE (SDMX / DANE)  ─┤   .py       por fecha +         + reglas DQ           + vistas SQL      └─ Dashboard web (datasets CSV)
 datos.gov.co (TRM)  ─┘             manifest SHA-256    (nulos, duplicados,   por pregunta de
                                                         rangos, frescura)    negocio
```

| Capa | Dónde | Qué contiene |
|---|---|---|
| Bronze | `data/bronze/<fecha>/<fuente>/` | Respuesta cruda de cada API + `manifest.jsonl` (URL, hash, bytes, tiempo) |
| Silver | `data/silver/observations.csv` | Formato largo: `indicator_id, country_iso3, freq, period, value, source_id` + `dq_report.json` |
| Gold | `warehouse/macro_colombia.db` | `fact_observation` + dimensiones país, indicador, fecha, sector, fuente + 10 vistas analíticas |

## Buenas prácticas aplicadas
- **Dirigido por metadatos**: todo indicador y país vive en `config/catalog.yml`; agregar uno no requiere código.
- **Idempotente e incremental**: UPSERT sobre la llave natural; re-ejecutar no duplica y absorbe revisiones de las fuentes.
- **Linaje y auditoría**: manifest por extracción, `etl_run_log` por corrida, `run_id` en cada fila de hechos, logs en `logs/`.
- **Calidad de datos**: nulos, duplicados, rangos de negocio, frescura por indicador y **reconciliación contable**
  (consumo = hogares + gobierno; PIB = valor agregado + impuestos). Si no cuadra, la corrida queda `PARCIAL`.
- **Resiliencia**: reintentos con backoff; una fuente caída no detiene el resto.
- **DDL versionado** en `sql/`, portable a PostgreSQL/SQL Server.

## Cómo correrlo
```bash
pip install pandas requests pyyaml xlsxwriter openpyxl
python3 run_pipeline.py            # usa el crudo del día si ya existe
python3 run_pipeline.py --refresh  # fuerza descarga completa
```
Tiempo típico: 25 s. Programable con cron, Task Scheduler o Airflow (un solo comando).

## Preguntas de negocio y vista SQL que las responde
| Pregunta | Vista | Frecuencia |
|---|---|---|
| Colombia vs. Suramérica en PIB | `v_gdp_region` | Anual |
| Política monetaria vs. inflación | `v_monetary` | Mensual |
| Inversión extranjera directa | `v_fdi` | Anual |
| Tasa de cambio por país | `v_fx`, `v_trm_monthly` | Mensual / diaria |
| Comportamiento sectorial y PIB por sectores | `v_sector_quarterly` | Trimestral |
| Componentes de oferta y demanda | `v_demand_quarterly` | Trimestral |
| IPC Colombia | `v_monetary` (cpi_yoy, cpi_mom) | Mensual |
| Confianza del consumidor | `v_confidence` | Mensual |
| KPIs de cabecera | `v_kpi_latest` | Último dato |

## Salidas
- `exports/excel/Macro_Colombia.xlsx`: portada con índice, una hoja por pregunta con tabla filtrable y gráfico, diccionario y linaje.
- `exports/powerbi/`: modelo estrella en CSV, `power_query.m`, `measures.dax`, `README.md` con relaciones y páginas sugeridas, y la base SQLite.
- `exports/dashboard/datasets/`: CSVs que alimentan el dashboard publicado.

## KNIME (opcional)
El mismo flujo se replica con nodos *GET Request* → *JSON Path / CSV Reader* → *Column Filter / Unpivoting* →
*Rule Engine* (DQ) → *DB Writer* sobre `macro_colombia.db`. Se recomienda mantener Python como motor y usar KNIME
solo si el cliente exige una herramienta visual low-code.

## Limitaciones conocidas
- Proyecciones del FMI no incluidas: la API del FMI bloquea descargas automatizadas.
- BIS publica tasas de política e IPC mensual para 6 países de la región (AR, BR, CL, CO, PE, MX).
- Datos anuales del Banco Mundial llegan hasta 2025; los trimestrales de DANE vía OCDE hasta T3-2026.
- La confianza del consumidor es el índice armonizado OCDE (basado en Fedesarrollo), no el balance original del ICC.
