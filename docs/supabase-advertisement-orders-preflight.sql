-- Auditoría de solo lectura antes de instalar la coordinación de Orders.
select
  to_regnamespace('ab_orders_dry_trial') is null as ensayo_revertido,
  to_regnamespace('ab_retire_concurrency_trial') is null as concurrencia_limpiada,
  to_regprocedure('public.archive_advertisement(uuid,uuid)') is not null as retiro_instalado,
  to_regprocedure('public.begin_advertisement_payment(uuid,uuid)') is not null as reserva_instalada,
  coalesce((select md5(regexp_replace(prosrc, '[[:space:]]+', '', 'g')) = '3f32037128beab32f00ac551ce51bad1' from pg_proc where oid = to_regprocedure('public.begin_advertisement_payment(uuid,uuid)')),false) as reserva_coincide_con_proyecto,
  coalesce(has_function_privilege('anon',to_regprocedure('public.begin_advertisement_payment(uuid,uuid)'),'EXECUTE'),false) as anon_reserva,
  coalesce(has_function_privilege('authenticated',to_regprocedure('public.begin_advertisement_payment(uuid,uuid)'),'EXECUTE'),false) as usuario_reserva,
  coalesce(has_function_privilege('service_role',to_regprocedure('public.begin_advertisement_payment(uuid,uuid)'),'EXECUTE'),false) as servidor_reserva,
  to_regprocedure('public.begin_advertisement_order_payment(uuid,uuid,text,text)') is not null as orders_ya_instalado,
  (select count(*) from public.advertisements where archived_at is not null) as publicidades_retiradas,
  (select count(*) from public.advertisement_payments where status = 'pending') as comprobantes_pendientes;
