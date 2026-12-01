-- Componentes de oferta y demanda: participación, crecimiento real a/a y contribución (pp)
with d as (
  select split_part(substr(indicator_id, 6), '_', 1) as component, period,
    max(case when indicator_id like '%\_REAL' escape '\' then value end) as real_value,
    max(case when indicator_id like '%\_NOM'  escape '\' then value end) as nom_value
  from {{ ref('fact_observation') }} where indicator_id like 'QDEM\_%' escape '\' group by all),
g as (select period, real_value as gdp_real, nom_value as gdp_nom from d where component='B1GQ')
select d.component,
  case d.component when 'P3' then 'Consumo final total' when 'P3HH' then 'Consumo de los hogares'
       when 'P3GOV' then 'Consumo del gobierno' when 'P5' then 'Formación bruta de capital'
       when 'P51G' then 'Formación bruta de capital fijo' when 'P6' then 'Exportaciones'
       when 'P7' then 'Importaciones' when 'B1GQ' then 'PIB' end as component_name,
  case d.component when 'P7' then 'Oferta' when 'B1GQ' then 'Oferta' else 'Demanda' end as side,
  d.period, d.real_value, d.nom_value,
  100.0 * d.nom_value / g.gdp_nom                       as share_gdp_nom,
  100.0 * (d.real_value / p.real_value - 1)             as growth_yoy,
  (case d.component when 'P7' then -1 else 1 end)
    * 100.0 * (d.real_value - p.real_value) / gp.gdp_real as contrib_pp
from d join g using (period)
left join d p  on p.component = d.component and p.period = {{ months_ago('d.period', 12) }}
left join g gp on gp.period = {{ months_ago('d.period', 12) }}
