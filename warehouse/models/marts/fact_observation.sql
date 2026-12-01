-- Hecho principal (grano: indicador x país x período), con la release que originó el valor
select o.indicator_id, o.country_iso3, o.freq, o.period,
       cast(strftime(o.period, '%Y%m%d') as integer) as date_key,
       o.value, i.source_id, o.dataset_id, o.release_id, o.valid_from as published_in_warehouse_at
from {{ ref('stg_observation') }} o
join {{ source('meta', 'indicator') }} i using (indicator_id)
