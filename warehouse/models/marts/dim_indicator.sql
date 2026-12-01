select i.*, s.source_name, s.license
from {{ source('meta', 'indicator') }} i
left join {{ source('meta', 'source') }} s using (source_id)
