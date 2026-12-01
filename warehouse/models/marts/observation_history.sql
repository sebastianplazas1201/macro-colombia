-- Historial completo de revisiones (todas las vintages) para el endpoint de linaje
select o.indicator_id, o.country_iso3, o.freq, o.period, o.value, o.release_id, o.dataset_id,
       o.valid_from, o.valid_to, o.is_current,
       r.url as source_url, r.marker as source_marker, r.extracted_at, r.sha256, r.raw_path
from {{ source('core', 'observation_vintage') }} o
left join {{ source('meta', 'source_release') }} r using (release_id)
