select r.*, s.source_name, d.title as dataset_title
from {{ source('meta', 'source_release') }} r
left join {{ source('meta', 'source') }} s using (source_id)
left join {{ source('meta', 'dataset') }} d using (dataset_id)
