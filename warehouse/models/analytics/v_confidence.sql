select f.country_iso3, c.country_name, f.period,
  max(case when indicator_id='CCI' then value end) as cci,
  max(case when indicator_id='BCI' then value end) as bci
from {{ ref('fact_observation') }} f join {{ ref('dim_country') }} c using (country_iso3)
where indicator_id in ('CCI','BCI')
group by all
