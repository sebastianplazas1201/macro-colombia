-- Tasa de cambio por país: variación m/m, a/a e índice ene-2020 = 100
with fx as (
  select country_iso3, period, value from {{ ref('fact_observation') }}
  where indicator_id='FX_USD_AVG' and freq='M'),
base as (select country_iso3, value as base from fx where period = date '2020-01-01')
select fx.country_iso3, c.country_name, c.currency, fx.period, fx.value as fx_usd,
  100.0 * (fx.value / pm.value - 1) as chg_mom,
  100.0 * (fx.value / py.value - 1) as chg_yoy,
  100.0 * fx.value / b.base          as idx_2020
from fx
join {{ ref('dim_country') }} c using (country_iso3)
left join fx pm on pm.country_iso3=fx.country_iso3 and pm.period={{ months_ago('fx.period', 1) }}
left join fx py on py.country_iso3=fx.country_iso3 and py.period={{ months_ago('fx.period', 12) }}
left join base b on b.country_iso3=fx.country_iso3
