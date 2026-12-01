select cast(date_trunc('month', period) as date) as period,
  avg(value) as trm_avg, min(value) as trm_min, max(value) as trm_max,
  arg_max(value, period) as trm_close, max(period) as last_day
from {{ ref('fact_observation') }}
where indicator_id='TRM'
group by 1
