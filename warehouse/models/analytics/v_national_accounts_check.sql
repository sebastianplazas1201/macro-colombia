-- Reconciliación contable a precios corrientes (usada por un asset check bloqueante)
with n as (
  select period,
    max(case when indicator_id='QDEM_P3_NOM'    then value end) as p3,
    max(case when indicator_id='QDEM_P3HH_NOM'  then value end) as hh,
    max(case when indicator_id='QDEM_P3GOV_NOM' then value end) as gov,
    max(case when indicator_id='QDEM_B1GQ_NOM'  then value end) as gdp,
    max(case when indicator_id='QVA_TOTAL_NOM'  then value end) as va,
    max(case when indicator_id='QVA_D21X31_NOM' then value end) as tax
  from {{ ref('fact_observation') }} where freq='Q' group by 1)
select period, p3, hh, gov, gdp, va, tax,
  abs(p3 - hh - gov) / nullif(p3, 0)  as consumo_gap,
  abs(gdp - va - tax) / nullif(gdp, 0) as pib_gap
from n
