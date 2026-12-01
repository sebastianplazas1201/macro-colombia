-- Política monetaria vs inflación (meta BanRep 3% ± 1)
with m as (
  select country_iso3, period,
    max(case when indicator_id='POLICY_RATE' then value end) as policy_rate,
    max(case when indicator_id='CPI_YOY'     then value end) as cpi_yoy,
    max(case when indicator_id='CPI_INDEX'   then value end) as cpi_index
  from {{ ref('fact_observation') }}
  where freq='M' and indicator_id in ('POLICY_RATE','CPI_YOY','CPI_INDEX')
  group by all)
select m.country_iso3, c.country_name, m.period, m.policy_rate, m.cpi_yoy, m.cpi_index,
  m.policy_rate - m.cpi_yoy                                            as real_rate_expost,
  100.0 * ((1 + m.policy_rate/100.0) / (1 + m.cpi_yoy/100.0) - 1)      as real_rate_fisher,
  100.0 * (m.cpi_index / p.cpi_index - 1)                              as cpi_mom,
  m.policy_rate - lag(m.policy_rate) over (partition by m.country_iso3 order by m.period) as policy_change_pp,
  case when m.country_iso3='COL' then 3.0 end as target,
  case when m.country_iso3='COL' then 2.0 end as target_low,
  case when m.country_iso3='COL' then 4.0 end as target_high
from m
join {{ ref('dim_country') }} c using (country_iso3)
left join m p on p.country_iso3 = m.country_iso3 and p.period = {{ months_ago('m.period', 1) }}
