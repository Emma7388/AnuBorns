-- Nombre en Supabase: Auditoría de índices y actividad de tablas.
-- Detalle: consulta estadísticas acumuladas e índices de tablas principales;
-- no consulta datos personales, no ejecuta EXPLAIN y no modifica la base.
-- Se puede conservar para comparar mediciones futuras.

with target_tables as (
  select unnest(array[
    'products', 'orders', 'order_items', 'sale_dispatches',
    'profiles', 'advertisements', 'advertisement_payments',
    'after_sales_cases', 'after_sales_events', 'audit_logs',
    'carts', 'cart_items', 'api_rate_limits'
  ]) as name
), table_stats as (
  select
    relname as tabla, n_live_tup as filas_estimadas,
    n_dead_tup as filas_obsoletas_estimadas, seq_scan as lecturas_secuenciales,
    idx_scan as lecturas_por_indice, last_analyze as ultimo_analisis,
    last_autoanalyze as ultimo_analisis_automatico
  from pg_stat_user_tables
  where schemaname = 'public' and relname in (select name from target_tables)
), indexes as (
  select tablename as tabla, indexname as indice, indexdef as definicion
  from pg_indexes
  where schemaname = 'public' and tablename in (select name from target_tables)
)
-- Un solo resultado evita perder una de las dos consultas en el editor.
select jsonb_build_object(
  'tablas', (select coalesce(jsonb_agg(to_jsonb(t) order by t.tabla), '[]'::jsonb) from table_stats t),
  'indices', (select coalesce(jsonb_agg(to_jsonb(i) order by i.tabla, i.indice), '[]'::jsonb) from indexes i)
) as auditoria_rendimiento;
