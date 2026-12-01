select country_iso3, country_name, region, year, fdi_usd, fdi_gdp,
  fdi_usd - lag(fdi_usd) over (partition by country_iso3 order by year) as fdi_change_usd,
  rank() over (partition by year order by fdi_usd desc)                 as rank_fdi
from {{ ref('v_annual_wide') }}
where region='Suramérica' and fdi_usd is not null
