select f.country_iso3, c.country_name, c.region, c.is_focus, year(f.period) as year,
  max(case when indicator_id='GDP_USD'     then value end) as gdp_usd,
  max(case when indicator_id='GDP_GROWTH'  then value end) as gdp_growth,
  max(case when indicator_id='GDP_PC_USD'  then value end) as gdp_pc_usd,
  max(case when indicator_id='GDP_PC_PPP'  then value end) as gdp_pc_ppp,
  max(case when indicator_id='CPI_ANNUAL'  then value end) as inflation,
  max(case when indicator_id='FDI_USD'     then value end) as fdi_usd,
  max(case when indicator_id='FDI_GDP'     then value end) as fdi_gdp,
  max(case when indicator_id='FX_OFFICIAL' then value end) as fx_official,
  max(case when indicator_id='VA_AGR'      then value end) as va_agr,
  max(case when indicator_id='VA_IND'      then value end) as va_ind,
  max(case when indicator_id='VA_MANUF'    then value end) as va_manuf,
  max(case when indicator_id='VA_SERV'     then value end) as va_serv,
  max(case when indicator_id='DEM_HH'      then value end) as dem_hh,
  max(case when indicator_id='DEM_GOV'     then value end) as dem_gov,
  max(case when indicator_id='DEM_INV'     then value end) as dem_inv,
  max(case when indicator_id='DEM_EXP'     then value end) as dem_exp,
  max(case when indicator_id='DEM_IMP'     then value end) as dem_imp,
  max(case when indicator_id='UNEMP'       then value end) as unemployment
from {{ ref('fact_observation') }} f
join {{ ref('dim_country') }} c using (country_iso3)
where f.freq = 'A'
group by all
