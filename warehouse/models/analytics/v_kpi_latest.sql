-- Último dato de Colombia por indicador, con su release de origen
select i.indicator_id, i.indicator_name, i.unit, i.topic, f.freq, f.period, f.value,
       f.release_id, f.source_id
from {{ ref('fact_observation') }} f
join {{ ref('dim_indicator') }} i using (indicator_id)
where f.country_iso3='COL'
qualify f.period = max(f.period) over (partition by f.indicator_id)
