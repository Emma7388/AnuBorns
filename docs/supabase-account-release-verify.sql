-- Solo lectura: verifica estructura y permisos después de la instalación coordinada.
with tablas(nombre) as (values ('after_sales_cases'),('after_sales_events'),('after_sales_stock_holds'),
 ('after_sales_exchange_reservations'),('after_sales_return_receipts'),('after_sales_refund_intents'),
 ('service_cancellation_requests'),('public_withdrawal_requests'),('account_lifecycle')),
guardas(tabla,trigger_name,function_name) as (values
 ('advertisement_payments','account_guard_advertisement_payment','guard_account_payment_creation'),
 ('product_publication_payments','account_guard_publication_payment','guard_account_payment_creation'),
 ('after_sales_cases','account_guard_after_sales_creation','guard_account_after_sales_creation'),
 ('after_sales_refund_intents','account_guard_refund_creation','guard_account_refund_creation'))
select
 (select count(*) from tablas t where not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=t.nombre and c.relrowsecurity)) as tablas_nuevas_sin_rls_o_ausentes,
 (select count(*) from tablas t where has_table_privilege('anon',to_regclass('public.'||t.nombre),'SELECT') or has_table_privilege('authenticated',to_regclass('public.'||t.nombre),'SELECT')) as tablas_con_lectura_publica,
 (select count(*) from guardas g where exists(select 1 from pg_trigger t join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace where t.tgrelid=to_regclass('public.'||g.tabla) and t.tgname=g.trigger_name and not t.tgisinternal and t.tgenabled in ('O','A') and n.nspname='public' and p.proname=g.function_name)) as guardas_activas,
 to_regprocedure('public.account_closure_readiness(uuid)') is not null as diagnostico_instalado,
 to_regprocedure('public.deactivate_account_lifecycle(uuid,uuid)') is not null as baja_instalada,
 to_regprocedure('public.reactivate_account_lifecycle(uuid)') is not null as recuperacion_instalada,
 has_function_privilege('anon','public.deactivate_account_lifecycle(uuid,uuid)','EXECUTE') as anon_puede_dar_baja,
 has_function_privilege('authenticated','public.deactivate_account_lifecycle(uuid,uuid)','EXECUTE') as usuario_puede_dar_baja,
 has_function_privilege('service_role','public.deactivate_account_lifecycle(uuid,uuid)','EXECUTE') as servidor_puede_dar_baja,
 has_function_privilege('anon','public.request_after_sale(uuid,uuid,bigint,text,text,integer)','EXECUTE') as anon_puede_crear_reclamo,
 has_function_privilege('authenticated','public.request_after_sale(uuid,uuid,bigint,text,text,integer)','EXECUTE') as usuario_puede_crear_reclamo,
 has_function_privilege('service_role','public.request_after_sale(uuid,uuid,bigint,text,text,integer)','EXECUTE') as servidor_puede_crear_reclamo;
