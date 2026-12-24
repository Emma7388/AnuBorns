-- PRUEBA PARA ENTORNO AISLADO: requiere la migración atómica instalada.
-- Crea sólo registros de prueba con el dueño de una publicidad existente y
-- termina en ROLLBACK. No consulta Mercado Pago ni altera el anuncio existente.
-- No ejecutar en producción. Esta prueba no demuestra concurrencia de sesiones.
begin;

do $$
declare
  v_owner uuid;
  v_ad uuid;
  v_first uuid;
  v_second uuid;
  v_first_mp text := 'test-' || gen_random_uuid()::text;
  v_rejected_mp text := 'test-' || gen_random_uuid()::text;
  v_second_mp text := 'test-' || gen_random_uuid()::text;
  v_state text;
  v_failure_ad uuid;
  v_failure_payment uuid;
  v_failure_name text := 'Fallo atómico ' || gen_random_uuid()::text;
  v_constraint_name text := 'ab_test_' || replace(gen_random_uuid()::text, '-', '');
  v_failure_observed boolean := false;
  v_duplicate_result jsonb;
begin
  -- Se usa una cuenta existente sin leer ni mostrar información de identidad.
  select user_id into v_owner from public.advertisements limit 1;
  if v_owner is null then raise exception 'La prueba necesita un usuario existente'; end if;
  -- La restricción afecta sólo al nombre aleatorio del anuncio de prueba.
  execute format('alter table public.advertisements add constraint %I check (brand_name <> %L or status <> %L) not valid',
    v_constraint_name, v_failure_name, 'pending_review');
  insert into public.advertisements(user_id, brand_name, image_url)
    values (v_owner, 'Prueba transaccional', 'test-image') returning id into v_ad;

  -- Reservar y acreditar el primer ciclo; simular un estado incompleto legado y
  -- comprobar que repetir la aprobación recupera la publicidad sin cobrar.
  v_first := (public.begin_advertisement_payment(v_ad, v_owner)->>'payment_id')::uuid;
  -- Un rechazo no cierra el ciclo y el siguiente pago conserva otro ID.
  perform public.apply_advertisement_payment(v_first, v_rejected_mp, 'rejected', null, 5000, 'ARS');
  select status into v_state from public.advertisement_payments where id = v_first;
  if v_state <> 'pending' then raise exception 'El rechazo cerró el ciclo'; end if;
  perform public.apply_advertisement_payment(v_first, v_first_mp, 'approved', null, 5000, 'ARS');
  if (select count(*) from public.advertisement_payment_attempts where advertisement_payment_id = v_first) <> 2 then
    raise exception 'No se conservaron ambos intentos';
  end if;
  update public.advertisements set status = 'awaiting_payment' where id = v_ad;
  perform public.apply_advertisement_payment(v_first, v_first_mp, 'approved', null, 5000, 'ARS');
  select status into v_state from public.advertisements where id = v_ad;
  if v_state <> 'pending_review' then raise exception 'Aprobación repetida: estado inesperado'; end if;

  -- Un evento pendiente tardío no debe degradar la aprobación del comprobante.
  perform public.apply_advertisement_payment(v_first, v_first_mp, 'pending', null, 5000, 'ARS');
  select status into v_state from public.advertisement_payments where id = v_first;
  if v_state <> 'approved' then raise exception 'Evento tardío degradó el pago'; end if;

  -- Una segunda acreditación no reemplaza la primera y queda registrada para revisión.
  v_duplicate_result := public.apply_advertisement_payment(v_first, 'test-' || gen_random_uuid()::text, 'approved', null, 5000, 'ARS');
  if v_duplicate_result->>'error' is distinct from 'multiple_approved_payments' then
    raise exception 'No se detectó la segunda acreditación';
  end if;
  if (select count(*) from public.advertisement_payment_attempts where advertisement_payment_id = v_first) <> 3 then
    raise exception 'No se conservó el intento acreditado adicional';
  end if;

  -- Simular vencimiento y un ciclo nuevo para probar un reembolso histórico.
  update public.advertisements set status = 'expired' where id = v_ad;
  v_second := (public.begin_advertisement_payment(v_ad, v_owner)->>'payment_id')::uuid;
  perform public.apply_advertisement_payment(v_second, v_second_mp, 'approved', null, 5000, 'ARS');
  update public.advertisements set status = 'approved' where id = v_ad;
  perform public.apply_advertisement_payment(v_first, v_first_mp, 'refunded', null, 5000, 'ARS');
  select status into v_state from public.advertisements where id = v_ad;
  if v_state <> 'approved' then raise exception 'Reembolso histórico afectó el ciclo vigente'; end if;

  -- Forzar un fallo en la segunda escritura con una restricción temporal.
  -- La subtransacción EXCEPTION revierte la RPC; ROLLBACK elimina la regla.
  insert into public.advertisements(user_id, brand_name, image_url)
    values (v_owner, v_failure_name, 'test-image') returning id into v_failure_ad;
  v_failure_payment := (public.begin_advertisement_payment(v_failure_ad, v_owner)->>'payment_id')::uuid;
  begin
    perform public.apply_advertisement_payment(v_failure_payment, 'test-' || gen_random_uuid()::text, 'approved', null, 5000, 'ARS');
  exception when check_violation then
    v_failure_observed := true;
  end;
  if not v_failure_observed then raise exception 'No se produjo el error de prueba'; end if;
  select status into v_state from public.advertisement_payments where id = v_failure_payment;
  if v_state <> 'pending' then raise exception 'El pago no se revirtió tras el fallo'; end if;
  raise notice 'Pruebas secuenciales aprobadas; se revertirán los registros de prueba.';
end;
$$;

rollback;
