{# Fecha desplazada n meses (portable DuckDB / PostgreSQL) #}
{% macro months_ago(col, n) -%}
  CAST({{ col }} - INTERVAL '{{ n }} months' AS DATE)
{%- endmacro %}
