-- Falla si hay más de una versión vigente por llave natural
select indicator_id, country_iso3, freq, period, count(*) as n
from {{ ref('fact_observation') }}
group by all having count(*) > 1
