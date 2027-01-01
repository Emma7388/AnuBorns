-- Nombre en Supabase: Tiempos agregados de consultas.
-- Detalle: identifica consultas por un número y muestra métricas acumuladas;
-- no devuelve el texto SQL, parámetros, usuarios ni datos personales.
-- Solo lectura. Puede conservarse para comparar una medición futura.
-- Los promedios y máximos no son percentiles y pueden incluir pruebas antiguas.

with statements as (
  select
    queryid::text as identificador,
    calls as ejecuciones,
    round(total_exec_time::numeric, 2) as tiempo_total_ms,
    round(mean_exec_time::numeric, 2) as promedio_ms,
    round(max_exec_time::numeric, 2) as maximo_ms,
    rows as filas_resultantes,
    shared_blks_hit as bloques_en_cache,
    shared_blks_read as bloques_leidos,
    temp_blks_written as bloques_temporales_escritos,
    array_remove(array[
      case when query ilike '%order_items%' then 'order_items' end,
      case when query ilike '%orders%' then 'orders' end,
      case when query ilike '%products%' then 'products' end,
      case when query ilike '%after_sales_cases%' then 'after_sales_cases' end,
      case when query ilike '%after_sales_events%' then 'after_sales_events' end,
      case when query ilike '%api_rate_limits%' then 'api_rate_limits' end,
      case when query ilike '%audit_logs%' then 'audit_logs' end,
      case when query ilike '%advertisements%' then 'advertisements' end
    ], null) as tablas_referenciadas
  from extensions.pg_stat_statements
  where dbid = (select oid from pg_database where datname = current_database())
    and queryid is not null
), by_total as (
  select * from statements order by tiempo_total_ms desc limit 15
), by_average as (
  -- Pedir varias ejecuciones reduce la influencia de un único caso atípico.
  select * from statements where ejecuciones >= 5 order by promedio_ms desc limit 15
)
select jsonb_build_object(
  'estadisticas_desde', (select stats_reset from extensions.pg_stat_statements_info),
  'por_tiempo_total', coalesce((select jsonb_agg(to_jsonb(t) order by t.tiempo_total_ms desc) from by_total t), '[]'::jsonb),
  'por_promedio', coalesce((select jsonb_agg(to_jsonb(a) order by a.promedio_ms desc) from by_average a), '[]'::jsonb)
) as resumen_tiempos;
