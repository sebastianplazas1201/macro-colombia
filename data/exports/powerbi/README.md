# Paquete Power BI - Macro Colombia

## Cargar el modelo (5 minutos)
1. Copie esta carpeta a su PC (p. ej. `C:\MacroColombia\powerbi\`).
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
