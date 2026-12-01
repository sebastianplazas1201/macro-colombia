with bounds as (select min(period) as d0, max(period) as d1 from {{ ref('stg_observation') }}),
days as (select cast(unnest(generate_series(d0, d1, interval 1 day)) as date) as date from bounds)
select cast(strftime(date, '%Y%m%d') as integer) as date_key, date,
       year(date) as year, quarter(date) as quarter, month(date) as month,
       ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'][month(date)] as month_name,
       strftime(date, '%Y-%m') as year_month, year(date) || '-T' || quarter(date) as year_quarter
from days
