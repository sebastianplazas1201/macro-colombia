-- PIB por ramas: participación nominal, crecimiento real a/a y contribución (pp)
with va as (
  select replace(replace(substr(indicator_id, 5), '_REAL', ''), '_NOM', '') as sector_code, period,
    max(case when indicator_id like '%\_REAL' escape '\' then value end) as real_value,
    max(case when indicator_id like '%\_NOM'  escape '\' then value end) as nom_value
  from {{ ref('fact_observation') }} where indicator_id like 'QVA\_%' escape '\' group by all),
gdp as (
  select period,
    max(case when indicator_id='QDEM_B1GQ_REAL' then value end) as gdp_real,
    max(case when indicator_id='QDEM_B1GQ_NOM'  then value end) as gdp_nom
  from {{ ref('fact_observation') }} where indicator_id like 'QDEM\_B1GQ\_%' escape '\' group by all)
select va.sector_code, s.sector_name, s.sector_group, s.sort_order, va.period,
  year(va.period) as year, quarter(va.period) as quarter,
  va.real_value, va.nom_value, g.gdp_real, g.gdp_nom,
  100.0 * va.nom_value / g.gdp_nom                    as share_gdp_nom,
  100.0 * (va.real_value / p.real_value - 1)          as growth_yoy,
  100.0 * (va.real_value - p.real_value) / gp.gdp_real as contrib_pp,
  100.0 * (g.gdp_real / gp.gdp_real - 1)              as gdp_growth_yoy
from va
join {{ ref('dim_sector') }} s using (sector_code)
join gdp g on g.period = va.period
left join va  p  on p.sector_code = va.sector_code and p.period = {{ months_ago('va.period', 12) }}
left join gdp gp on gp.period = {{ months_ago('va.period', 12) }}
