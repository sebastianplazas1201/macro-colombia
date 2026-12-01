-- FMI World Economic Outlook: historia y proyecciones por país y año.
-- is_projection = año posterior al último dato observado que reporta el FMI para ese país.
with obs as (
  select indicator_id, country_iso3, year(period) as year, value, release_id
  from {{ ref('fact_observation') }}
  where indicator_id like 'WEO\_%' escape '\' and indicator_id <> 'WEO_LAST_ACTUAL'
),
last_actual as (
  select country_iso3, cast(arg_max(value, period) as integer) as last_actual_year
  from {{ ref('fact_observation') }} where indicator_id = 'WEO_LAST_ACTUAL' group by 1
)
select o.country_iso3, c.country_name, c.is_focus, o.year,
       max(case when indicator_id = 'WEO_GDP_GROWTH' then value end) as gdp_growth,
       max(case when indicator_id = 'WEO_CPI' then value end)        as inflation,
       max(case when indicator_id = 'WEO_UNEMP' then value end)      as unemployment,
       max(case when indicator_id = 'WEO_CA_GDP' then value end)     as current_account_gdp,
       max(case when indicator_id = 'WEO_DEBT_GDP' then value end)   as gov_debt_gdp,
       la.last_actual_year,
       o.year > la.last_actual_year as is_projection,
       max(o.release_id) as release_id
from obs o
join {{ ref('dim_country') }} c using (country_iso3)
left join last_actual la using (country_iso3)
group by all
