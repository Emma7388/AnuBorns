-- Nombre en Supabase: Fuentes técnicas de consultas destacadas.
-- Detalle: clasifica roles conocidos y referencias técnicas usando etiquetas
-- fijas. No devuelve SQL, parámetros, usuarios ni datos de registros.
-- Solo lectura; se puede conservar para una medición posterior.

with selected as (
  select s.queryid::text as identificador, s.calls as ejecuciones,
    round(s.total_exec_time::numeric, 2) as tiempo_total_ms,
    round(s.mean_exec_time::numeric, 2) as promedio_ms,
    s.temp_blks_written as bloques_temporales_escritos,
    -- Solo se muestran nombres de roles de plataforma presentes en la lista.
    case when r.rolname in ('postgres', 'service_role', 'authenticator',
      'supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin',
      'supabase_read_only_user', 'supabase_realtime_admin', 'anon', 'authenticated')
      then r.rolname else 'otro rol o no visible' end as rol_tecnico,
    case when s.query is null or s.query = '<insufficient privilege>'
      then 'texto no visible' else 'texto visible para clasificación' end as visibilidad,
    -- Referencias aproximadas: las coincidencias no prueban causa ni origen.
    array_remove(array[
      case when s.query ilike '%pg_sleep%' then 'espera de prueba' end,
      case when s.query ilike '%pg_stat_statements%' then 'estadísticas de consultas' end,
      case when s.query ilike '%pg_stat_activity%' then 'actividad de base' end,
      case when s.query ilike '%pg_locks%' then 'bloqueos de base' end,
      case when s.query ilike '%pg_stat_database%' then 'estadísticas de base' end,
      case when s.query ilike '%pg_class%' or s.query ilike '%pg_attribute%'
        or s.query ilike '%pg_namespace%' or s.query ilike '%pg_type%'
        or s.query ilike '%pg_proc%' or s.query ilike '%information_schema%'
        then 'catálogo de PostgreSQL' end,
      case when s.query ilike '%consume_api_rate_limit%' or s.query ilike '%api_rate_limits%'
        then 'límite de solicitudes' end,
      case when s.query ilike '%order_items%' then 'items de orden' end,
      case when s.query ilike '%orders%' then 'órdenes' end,
      case when s.query ilike '%products%' then 'productos' end,
      case when s.query ilike '%after_sales%' then 'posventa' end,
      case when s.query ilike '%auth.%' then 'autenticación' end,
      case when s.query ilike '%storage.%' then 'almacenamiento' end,
      case when s.query ilike '%cron.%' or s.query ilike '%pg_cron%' then 'tarea programada' end,
      case when s.query ilike '%realtime.%' then 'tiempo real' end,
      case when s.query ilike '%graphql%' then 'GraphQL' end
    ], null) as categorias_aproximadas
  from extensions.pg_stat_statements s
  left join pg_roles r on r.oid = s.userid
  where s.dbid = (select oid from pg_database where datname = current_database())
    and s.queryid::text in (
      '6565254242473816237', '-7726440967385220442',
      '-3076875962393720596', '-2647655532108368607',
      '-7374651847902805828'
    )
)
select jsonb_build_object(
  'nota', 'El rol y las etiquetas son orientativos; no demuestran por sí solos la causa ni quién inició la consulta.',
  'estadisticas_desde', (select stats_reset from extensions.pg_stat_statements_info),
  'consultas', coalesce(jsonb_agg(to_jsonb(s) order by s.tiempo_total_ms desc), '[]'::jsonb)
) as fuentes_tecnicas
from selected s;
