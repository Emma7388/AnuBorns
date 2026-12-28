-- Solo lectura: inspecciona permisos y políticas, sin consultar datos de usuarios.
with objetivos(esquema, tabla) as (
  values ('public','profiles'),('public','products'),('public','orders'),
    ('public','order_items'),('public','carts'),('public','cart_items'),
    ('public','advertisements'),('public','advertisement_payments'),
    ('public','sale_dispatches'),('public','purchase_status_reads'),
    ('storage','objects')
), tablas as (
  select o.esquema,o.tabla,c.oid,
    coalesce(c.relrowsecurity,false) as rls,
    coalesce(c.relforcerowsecurity,false) as rls_forzado
  from objetivos o
  left join pg_namespace n on n.nspname=o.esquema
  left join pg_class c on c.relnamespace=n.oid and c.relname=o.tabla
), funciones as (
  select p.oid,p.proname,pg_get_function_identity_arguments(p.oid) as argumentos
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prosecdef
    and has_function_privilege('authenticated',p.oid,'EXECUTE')
)
select jsonb_build_object(
  'tablas',coalesce((select jsonb_agg(jsonb_build_object(
    'esquema',esquema,'tabla',tabla,'existe',oid is not null,
    'rls',rls,'rls_forzado',rls_forzado,
    'usuario_lee',case when oid is null then false else has_table_privilege('authenticated',oid,'SELECT') end,
    'usuario_inserta',case when oid is null then false else has_table_privilege('authenticated',oid,'INSERT') end,
    'usuario_modifica',case when oid is null then false else has_table_privilege('authenticated',oid,'UPDATE') end,
    'usuario_borra',case when oid is null then false else has_table_privilege('authenticated',oid,'DELETE') end
  ) order by esquema,tabla) from tablas),'[]'::jsonb),
  'politicas',coalesce((select jsonb_agg(jsonb_build_object(
    'esquema',p.schemaname,'tabla',p.tablename,'nombre',p.policyname,
    'roles',p.roles,'comando',p.cmd,'tipo',p.permissive
  ) order by p.schemaname,p.tablename,p.policyname)
    from pg_policies p join objetivos o on o.esquema=p.schemaname and o.tabla=p.tablename),'[]'::jsonb),
  'funciones_definer_ejecutables',coalesce((select jsonb_agg(jsonb_build_object(
    'nombre',proname,'argumentos',argumentos
  ) order by proname,argumentos) from funciones),'[]'::jsonb)
) as auditoria_acceso_cuenta;
