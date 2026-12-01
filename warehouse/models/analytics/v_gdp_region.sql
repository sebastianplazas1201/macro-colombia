-- Colombia vs Suramérica: tamaño, ranking, participación y crecimiento
select w.*,
  rank() over (partition by year order by gdp_usd desc)                         as rank_gdp,
  rank() over (partition by year order by gdp_pc_ppp desc nulls last)           as rank_gdp_pc_ppp,
  rank() over (partition by year order by gdp_growth desc nulls last)           as rank_growth,
  100.0 * gdp_usd / sum(gdp_usd) over (partition by year)                       as share_sa_gdp,
  avg(gdp_growth) over (partition by year)                                      as sa_avg_growth
from {{ ref('v_annual_wide') }} w
where region = 'Suramérica' and gdp_usd is not null
