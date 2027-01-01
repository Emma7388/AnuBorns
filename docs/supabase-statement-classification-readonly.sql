-- Nombre en Supabase: Origen técnico de consultas destacadas.
-- Detalle: clasifica unas consultas del diagnóstico anterior con etiquetas
-- genéricas. No devuelve texto SQL, parámetros, identidades ni datos de filas.
-- Solo lectura; se puede conservar para continuar la investigación.

with selected as (
  select queryid::text as identificador, calls as ejecuciones,
    round(total_exec_time::numeric, 2) as tiempo_total_ms,
    round(mean_exec_time::numeric, 2) as promedio_ms,
    temp_blks_written as bloques_temporales_escritos,
    case
      when query is null or query = '<insufficient privilege>' then 'texto no visible para este rol'
      else 'texto disponible para clasificación'
    end as visibilidad,
    -- Las etiquetas provienen de una lista fija; el texto original nunca sale.
    array_remove(array[
      case when query ilike '%pg_sleep%' then 'espera de prueba' end,
      case when query ilike '%pg_stat_statements%' then 'estadísticas de consultas' end,
      case when query ilike '%pg_catalog%' or query ilike '%information_schema%' then 'metadatos de base' end,
      case when query ilike '%consume_api_rate_limit%' then 'límite de solicitudes' end,
      case when query ilike '%get_seller_sales_page%' then 'listado de ventas' end,
      case when query ilike '%after_sales%' then 'posventa' end,
      case when query ilike '%auth.%' then 'autenticación' end,
      case when query ilike '%storage.%' then 'almacenamiento' end,
      case when query ilike '%graphql%' then 'GraphQL' end
    ], null) as categorias_aproximadas,
    case
      when query is null or query = '<insufficient privilege>' then 'desconocido'
      when ltrim(query) ilike 'select%' then 'select'
      when ltrim(query) ilike 'insert%' then 'insert'
      when ltrim(query) ilike 'update%' then 'update'
      when ltrim(query) ilike 'delete%' then 'delete'
      when ltrim(query) ilike 'with%' then 'with'
      when ltrim(query) ilike 'call%' then 'call'
      else 'otro o envuelto'
    end as tipo_aproximado
  from extensions.pg_stat_statements
  where dbid = (select oid from pg_database where datname = current_database())
    and queryid::text in (
      '6565254242473816237', '-7726440967385220442',
      '-3076875962393720596', '-2647655532108368607',
      '-7374651847902805828', '5457019535816659310'
    )
)
select jsonb_build_object(
  'nota', 'Las categorías son aproximadas y no identifican por sí solas el origen ni la causa de la latencia.',
  'estadisticas_desde', (select stats_reset from extensions.pg_stat_statements_info),
  'consultas', coalesce(jsonb_agg(to_jsonb(s) order by s.tiempo_total_ms desc), '[]'::jsonb)
) as clasificacion_tecnica
from selected s;
