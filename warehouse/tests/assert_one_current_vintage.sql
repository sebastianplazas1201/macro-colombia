-- Falla si una versión vigente tiene fecha de cierre o una cerrada sigue vigente
select * from {{ ref('observation_history') }}
where (is_current and valid_to is not null) or (not is_current and valid_to is null)
