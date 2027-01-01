-- Nombre en Supabase: Disponibilidad de estadísticas de consultas.
-- Detalle: identifica el esquema y permisos de lectura de pg_stat_statements.
-- No muestra consultas, usuarios ni parámetros; no crea ni modifica nada.
-- Se puede conservar para futuras auditorías.

select jsonb_build_object(
  'extension_instalada', exists (select 1 from pg_extension where extname = 'pg_stat_statements'),
  'vistas', coalesce((
    select jsonb_agg(jsonb_build_object(
      'esquema', n.nspname,
      'nombre', c.relname,
      'puede_leer', has_table_privilege(c.oid, 'SELECT')
    ) order by n.nspname, c.relname)
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('v', 'm')
      and c.relname in ('pg_stat_statements', 'pg_stat_statements_info')
  ), '[]'::jsonb)
) as diagnostico_estadisticas;
