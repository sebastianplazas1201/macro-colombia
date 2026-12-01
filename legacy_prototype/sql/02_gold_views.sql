-- =====================================================================
--  Capa GOLD: vistas analíticas (una por pregunta de negocio)
-- =====================================================================

-- Helper: pivote anual por país
DROP VIEW IF EXISTS v_annual_wide;
CREATE VIEW v_annual_wide AS
SELECT f.country_iso3, c.country_name, c.region, c.is_focus,
       CAST(substr(f.period,1,4) AS INTEGER) AS year,
       MAX(CASE WHEN indicator_id='GDP_USD'     THEN value END) AS gdp_usd,
       MAX(CASE WHEN indicator_id='GDP_GROWTH'  THEN value END) AS gdp_growth,
       MAX(CASE WHEN indicator_id='GDP_PC_USD'  THEN value END) AS gdp_pc_usd,
       MAX(CASE WHEN indicator_id='GDP_PC_PPP'  THEN value END) AS gdp_pc_ppp,
       MAX(CASE WHEN indicator_id='CPI_ANNUAL'  THEN value END) AS inflation,
       MAX(CASE WHEN indicator_id='FDI_USD'     THEN value END) AS fdi_usd,
       MAX(CASE WHEN indicator_id='FDI_GDP'     THEN value END) AS fdi_gdp,
       MAX(CASE WHEN indicator_id='FX_OFFICIAL' THEN value END) AS fx_official,
       MAX(CASE WHEN indicator_id='VA_AGR'      THEN value END) AS va_agr,
       MAX(CASE WHEN indicator_id='VA_IND'      THEN value END) AS va_ind,
       MAX(CASE WHEN indicator_id='VA_MANUF'    THEN value END) AS va_manuf,
       MAX(CASE WHEN indicator_id='VA_SERV'     THEN value END) AS va_serv,
       MAX(CASE WHEN indicator_id='DEM_HH'      THEN value END) AS dem_hh,
       MAX(CASE WHEN indicator_id='DEM_GOV'     THEN value END) AS dem_gov,
       MAX(CASE WHEN indicator_id='DEM_INV'     THEN value END) AS dem_inv,
       MAX(CASE WHEN indicator_id='DEM_EXP'     THEN value END) AS dem_exp,
       MAX(CASE WHEN indicator_id='DEM_IMP'     THEN value END) AS dem_imp,
       MAX(CASE WHEN indicator_id='UNEMP'       THEN value END) AS unemployment
FROM fact_observation f JOIN dim_country c USING (country_iso3)
WHERE f.freq='A'
GROUP BY 1,2,3,4,5;

-- 1) Colombia vs Suramérica en PIB: tamaño, ranking, participación, crecimiento
DROP VIEW IF EXISTS v_gdp_region;
CREATE VIEW v_gdp_region AS
SELECT w.*,
       RANK() OVER (PARTITION BY year ORDER BY gdp_usd DESC)     AS rank_gdp,
       RANK() OVER (PARTITION BY year ORDER BY gdp_pc_ppp DESC)  AS rank_gdp_pc_ppp,
       RANK() OVER (PARTITION BY year ORDER BY gdp_growth DESC)  AS rank_growth,
       100.0 * gdp_usd / SUM(gdp_usd) OVER (PARTITION BY year)   AS share_sa_gdp,
       AVG(gdp_growth) OVER (PARTITION BY year)                  AS sa_avg_growth
FROM v_annual_wide w
WHERE region = 'Suramérica' AND gdp_usd IS NOT NULL;

-- 2) Política monetaria vs inflación (mensual, todos los países BIS)
DROP VIEW IF EXISTS v_monetary;
CREATE VIEW v_monetary AS
WITH m AS (
  SELECT country_iso3, period,
         MAX(CASE WHEN indicator_id='POLICY_RATE' THEN value END) AS policy_rate,
         MAX(CASE WHEN indicator_id='CPI_YOY'     THEN value END) AS cpi_yoy,
         MAX(CASE WHEN indicator_id='CPI_INDEX'   THEN value END) AS cpi_index
  FROM fact_observation WHERE freq='M' AND indicator_id IN ('POLICY_RATE','CPI_YOY','CPI_INDEX')
  GROUP BY 1,2)
SELECT m.country_iso3, c.country_name, m.period,
       m.policy_rate, m.cpi_yoy, m.cpi_index,
       m.policy_rate - m.cpi_yoy                                         AS real_rate_expost,
       100.0*((1+m.policy_rate/100.0)/(1+m.cpi_yoy/100.0)-1)             AS real_rate_fisher,
       100.0*(m.cpi_index / p.cpi_index - 1)                             AS cpi_mom,
       m.policy_rate - LAG(m.policy_rate) OVER (PARTITION BY m.country_iso3 ORDER BY m.period) AS policy_change_pp,
       CASE WHEN m.country_iso3='COL' THEN 3.0 END                       AS target,
       CASE WHEN m.country_iso3='COL' THEN 2.0 END                       AS target_low,
       CASE WHEN m.country_iso3='COL' THEN 4.0 END                       AS target_high
FROM m JOIN dim_country c USING (country_iso3)
LEFT JOIN m p ON p.country_iso3 = m.country_iso3 AND p.period = date(m.period,'-1 month');

-- 3) Inversión extranjera directa
DROP VIEW IF EXISTS v_fdi;
CREATE VIEW v_fdi AS
SELECT country_iso3, country_name, region, year, fdi_usd, fdi_gdp,
       fdi_usd - LAG(fdi_usd) OVER (PARTITION BY country_iso3 ORDER BY year) AS fdi_change_usd,
       RANK() OVER (PARTITION BY year ORDER BY fdi_usd DESC)                  AS rank_fdi
FROM v_annual_wide WHERE region='Suramérica' AND fdi_usd IS NOT NULL;

-- 4) Tasa de cambio por país: variación m/m, a/a, índice base ene-2020=100
DROP VIEW IF EXISTS v_fx;
CREATE VIEW v_fx AS
WITH fx AS (SELECT country_iso3, period, value FROM fact_observation
            WHERE indicator_id='FX_USD_AVG' AND freq='M'),
base AS (SELECT country_iso3, value AS base FROM fx WHERE period='2020-01-01')
SELECT fx.country_iso3, c.country_name, c.currency, fx.period, fx.value AS fx_usd,
       100.0*(fx.value/pm.value-1) AS chg_mom,
       100.0*(fx.value/py.value-1) AS chg_yoy,
       100.0*fx.value/b.base        AS idx_2020
FROM fx JOIN dim_country c USING (country_iso3)
LEFT JOIN fx pm ON pm.country_iso3=fx.country_iso3 AND pm.period=date(fx.period,'-1 month')
LEFT JOIN fx py ON py.country_iso3=fx.country_iso3 AND py.period=date(fx.period,'-12 months')
LEFT JOIN base b ON b.country_iso3=fx.country_iso3;

-- TRM diaria -> mensual (promedio, cierre, volatilidad)
DROP VIEW IF EXISTS v_trm_monthly;
CREATE VIEW v_trm_monthly AS
SELECT substr(period,1,7)||'-01' AS period,
       AVG(value) AS trm_avg, MIN(value) AS trm_min, MAX(value) AS trm_max,
       (SELECT value FROM fact_observation t2 WHERE t2.indicator_id='TRM'
          AND substr(t2.period,1,7)=substr(t.period,1,7) ORDER BY t2.period DESC LIMIT 1) AS trm_close
FROM fact_observation t WHERE indicator_id='TRM' GROUP BY 1;

-- 5 y 7) Comportamiento sectorial (oferta) frente al PIB - trimestral Colombia
DROP VIEW IF EXISTS v_sector_quarterly;
CREATE VIEW v_sector_quarterly AS
WITH va AS (
  SELECT replace(replace(substr(indicator_id,5),'_REAL',''),'_NOM','') AS sector_code, period,
         MAX(CASE WHEN indicator_id LIKE '%_REAL' THEN value END) AS real_value,
         MAX(CASE WHEN indicator_id LIKE '%_NOM'  THEN value END) AS nom_value
  FROM fact_observation WHERE indicator_id LIKE 'QVA_%' GROUP BY 1,2),
gdp AS (
  SELECT period,
         MAX(CASE WHEN indicator_id='QDEM_B1GQ_REAL' THEN value END) AS gdp_real,
         MAX(CASE WHEN indicator_id='QDEM_B1GQ_NOM'  THEN value END) AS gdp_nom
  FROM fact_observation WHERE indicator_id LIKE 'QDEM_B1GQ_%' GROUP BY 1)
SELECT va.sector_code, s.sector_name, s.sector_group, s.sort_order, va.period,
       CAST(substr(va.period,1,4) AS INTEGER) AS year,
       (CAST(substr(va.period,6,2) AS INTEGER)+2)/3 AS quarter,
       va.real_value, va.nom_value, g.gdp_real, g.gdp_nom,
       100.0*va.nom_value/g.gdp_nom                         AS share_gdp_nom,
       100.0*(va.real_value/p.real_value-1)                 AS growth_yoy,
       100.0*(va.real_value-p.real_value)/gp.gdp_real       AS contrib_pp,
       100.0*(g.gdp_real/gp.gdp_real-1)                     AS gdp_growth_yoy
FROM va
JOIN dim_sector s USING (sector_code)
JOIN gdp g ON g.period = va.period
LEFT JOIN va  p  ON p.sector_code = va.sector_code AND p.period = date(va.period,'-12 months')
LEFT JOIN gdp gp ON gp.period = date(va.period,'-12 months');

-- 6) Componentes de oferta y demanda - trimestral Colombia
DROP VIEW IF EXISTS v_demand_quarterly;
CREATE VIEW v_demand_quarterly AS
WITH d AS (
  SELECT substr(indicator_id,6, instr(substr(indicator_id,6),'_')-1) AS component, period,
         MAX(CASE WHEN indicator_id LIKE '%_REAL' THEN value END) AS real_value,
         MAX(CASE WHEN indicator_id LIKE '%_NOM'  THEN value END) AS nom_value
  FROM fact_observation WHERE indicator_id LIKE 'QDEM_%' GROUP BY 1,2),
g AS (SELECT period, real_value AS gdp_real, nom_value AS gdp_nom FROM d WHERE component='B1GQ')
SELECT d.component,
       CASE d.component WHEN 'P3' THEN 'Consumo final total' WHEN 'P3HH' THEN 'Consumo de los hogares'
            WHEN 'P3GOV' THEN 'Consumo del gobierno' WHEN 'P5' THEN 'Formación bruta de capital'
            WHEN 'P51G' THEN 'Formación bruta de capital fijo' WHEN 'P6' THEN 'Exportaciones'
            WHEN 'P7' THEN 'Importaciones' WHEN 'B1GQ' THEN 'PIB' END AS component_name,
       CASE d.component WHEN 'P7' THEN 'Oferta' WHEN 'B1GQ' THEN 'Oferta' ELSE 'Demanda' END AS side,
       d.period, d.real_value, d.nom_value,
       100.0*d.nom_value/g.gdp_nom                                     AS share_gdp_nom,
       100.0*(d.real_value/p.real_value-1)                             AS growth_yoy,
       (CASE d.component WHEN 'P7' THEN -1 ELSE 1 END)
         *100.0*(d.real_value-p.real_value)/gp.gdp_real                AS contrib_pp
FROM d JOIN g USING (period)
LEFT JOIN d p  ON p.component=d.component AND p.period=date(d.period,'-12 months')
LEFT JOIN g gp ON gp.period=date(d.period,'-12 months');

-- 9) Confianza del consumidor y empresarial
DROP VIEW IF EXISTS v_confidence;
CREATE VIEW v_confidence AS
SELECT country_iso3, c.country_name, period,
       MAX(CASE WHEN indicator_id='CCI' THEN value END) AS cci,
       MAX(CASE WHEN indicator_id='BCI' THEN value END) AS bci
FROM fact_observation JOIN dim_country c USING (country_iso3)
WHERE indicator_id IN ('CCI','BCI') GROUP BY 1,2,3;

-- KPIs de cabecera (último dato disponible por indicador para Colombia)
DROP VIEW IF EXISTS v_kpi_latest;
CREATE VIEW v_kpi_latest AS
SELECT i.indicator_id, i.indicator_name, i.unit, i.topic, f.freq, f.period, f.value
FROM fact_observation f JOIN dim_indicator i USING (indicator_id)
WHERE f.country_iso3='COL'
  AND f.period = (SELECT MAX(period) FROM fact_observation x
                  WHERE x.indicator_id=f.indicator_id AND x.country_iso3='COL');
