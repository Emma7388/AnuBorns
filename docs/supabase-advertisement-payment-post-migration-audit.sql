-- Auditoría de solo lectura para ejecutar DESPUÉS de la migración atómica.
-- No muestra identificadores de usuarios ni modifica pagos.
select
  to_regclass('public.advertisement_payment_attempts') is not null as tabla_intentos_instalada,
  to_regprocedure('public.begin_advertisement_payment(uuid,uuid)') is not null as funcion_reserva_instalada,
  to_regprocedure('public.apply_advertisement_payment(uuid,text,text,text,numeric,text)') is not null as funcion_pago_instalada,
  has_function_privilege('anon', 'public.begin_advertisement_payment(uuid,uuid)', 'execute') as anon_reserva,
  has_function_privilege('authenticated', 'public.begin_advertisement_payment(uuid,uuid)', 'execute') as usuario_reserva,
  has_function_privilege('service_role', 'public.begin_advertisement_payment(uuid,uuid)', 'execute') as servidor_reserva,
  has_function_privilege('anon', 'public.apply_advertisement_payment(uuid,text,text,text,numeric,text)', 'execute') as anon_actualiza_pago,
  has_function_privilege('authenticated', 'public.apply_advertisement_payment(uuid,text,text,text,numeric,text)', 'execute') as usuario_actualiza_pago,
  has_function_privilege('service_role', 'public.apply_advertisement_payment(uuid,text,text,text,numeric,text)', 'execute') as servidor_actualiza_pago,
  has_table_privilege('anon', 'public.advertisement_payment_attempts', 'select') as anon_lee_intentos,
  has_table_privilege('authenticated', 'public.advertisement_payment_attempts', 'select') as usuario_lee_intentos,
  (select count(*) from public.advertisements where status = 'approved') as publicidades_aprobadas,
  (select count(*) from public.advertisements a where a.status = 'approved' and not exists (
    select 1 from public.advertisement_payments p
    where p.id = a.current_payment_id and p.advertisement_id = a.id
      and p.user_id = a.user_id and p.status = 'approved'
  )) as aprobadas_sin_pago_asociado,
  (select count(*) from public.advertisement_payments p
    where p.payment_id is not null and not exists (
      select 1 from public.advertisement_payment_attempts t
      where t.payment_id = p.payment_id and t.advertisement_payment_id = p.id
    )) as pagos_sin_intento_asociado;
