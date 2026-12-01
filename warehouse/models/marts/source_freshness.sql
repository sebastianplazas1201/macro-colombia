-- Frescura por fuente: última verificación, última publicación detectada y estado vs SLA
with last_probe as (
  select source_id, max(checked_at) filter (where ok) as last_check_ok, max(checked_at) as last_check
  from {{ source('meta', 'probe_log') }} group by 1),
last_release as (
  select source_id, max(extracted_at) as last_release_at, count(*) as releases
  from {{ source('meta', 'source_release') }} where status = 'parsed' group by 1)
select s.source_id, s.source_name, s.license, s.probe_kind, s.poll_minutes, s.sla_hours,
       coalesce(p.last_check_ok, r.last_release_at) as last_successful_check,
       r.last_release_at, r.releases,
       case when coalesce(p.last_check_ok, r.last_release_at) is null then 'sin_datos'
            when coalesce(p.last_check_ok, r.last_release_at) < now() - (s.sla_hours * interval 1 hour) then 'atrasado'
            else 'al_dia' end as status
from {{ source('meta', 'source') }} s
left join last_probe p using (source_id)
left join last_release r using (source_id)
