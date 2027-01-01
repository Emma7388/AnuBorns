-- Nombre en Supabase: Uso y dependencias de índices candidatos.
-- Detalle: muestra lecturas acumuladas, tamaño y restricciones de índices
-- potencialmente solapados. No elimina ni modifica objetos ni datos.
-- Se puede conservar en el editor para futuras comparaciones.

with candidates as (
  select s.relname as tabla, s.indexrelname as indice, s.idx_scan as lecturas_indice,
    s.idx_tup_read as entradas_leidas, s.idx_tup_fetch as filas_obtenidas,
    pg_relation_size(s.indexrelid) as tamano_bytes,
    i.indisunique as unico, i.indisprimary as primario,
    coalesce((
      select jsonb_agg(c.conname order by c.conname)
      from pg_constraint c where c.conindid = s.indexrelid
    ), '[]'::jsonb) as restricciones
  from pg_stat_user_indexes s
  join pg_index i on i.indexrelid = s.indexrelid
  where s.schemaname = 'public'
    and s.relname in ('carts', 'products', 'order_items', 'sale_dispatches', 'after_sales_events', 'after_sales_cases')
)
select jsonb_build_object(
  'estadisticas_desde', (select stats_reset from pg_stat_database where datname = current_database()),
  'pg_stat_statements_instalado', exists (select 1 from pg_extension where extname = 'pg_stat_statements'),
  'indices', (select coalesce(jsonb_agg(to_jsonb(c) order by c.tabla, c.indice), '[]'::jsonb) from candidates c)
) as auditoria_indices;
