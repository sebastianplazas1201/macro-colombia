-- Versión vigente de cada observación, con su origen
select o.indicator_id, o.country_iso3, o.freq, o.period, o.value,
       o.release_id, o.dataset_id, o.valid_from
from {{ source('core', 'observation_vintage') }} o
where o.is_current
