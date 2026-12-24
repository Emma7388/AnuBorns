-- ENSAYO SIN COMMIT: crea funciones y datos de prueba sólo dentro de la transacción.
-- Debe ejecutarse completo de una vez; requiere un usuario de publicidad existente.
-- La transacción puede bloquear temporalmente operaciones sobre estas tablas.
-- No consulta Mercado Pago. ROLLBACK revierte esquema, políticas y datos de prueba.
begin;

alter table public.advertisements
  add column if not exists current_payment_id uuid references public.advertisement_payments(id);

-- Un ciclo puede tener varios intentos de Mercado Pago, cada uno con su ID.
create table if not exists public.advertisement_payment_attempts (
  payment_id text primary key,
  advertisement_payment_id uuid not null references public.advertisement_payments(id) on delete restrict,
  status text not null,
  status_detail text,
  updated_at timestamptz not null default now()
);
alter table public.advertisement_payment_attempts enable row level security;
revoke all on public.advertisement_payment_attempts from public, anon, authenticated;
grant select, insert, update, delete on public.advertisement_payment_attempts to service_role;

-- Preservar el identificador ya registrado en los comprobantes históricos.
insert into public.advertisement_payment_attempts(payment_id, advertisement_payment_id, status, status_detail)
select payment_id, id, coalesce(nullif(payment_status, ''), status), payment_detail
from public.advertisement_payments where payment_id is not null
on conflict (payment_id) do nothing;

-- Sólo asociar automáticamente cuando hay exactamente un comprobante propio.
with unique_payment as (
  select advertisement_id, user_id, min(id::text)::uuid as payment_id
  from public.advertisement_payments
  group by advertisement_id, user_id having count(*) = 1
)
update public.advertisements a set current_payment_id = p.payment_id
from unique_payment p
where a.id = p.advertisement_id and a.user_id = p.user_id
  and a.current_payment_id is null;

-- Una preferencia histórica con rechazo y enlace guardado sigue siendo un
-- ciclo pendiente. El ID anterior ya quedó conservado en la tabla de intentos.
update public.advertisement_payments p set status = 'pending', payment_id = null
from public.advertisements a
where a.current_payment_id = p.id and a.id = p.advertisement_id and a.user_id = p.user_id
  and a.status = 'awaiting_payment' and p.status in ('rejected', 'cancelled')
  and p.init_point is not null
  and not exists (select 1 from public.advertisement_payments other
    where other.advertisement_id = p.advertisement_id and other.status = 'pending' and other.id <> p.id);

-- Reserva de un ciclo: el bloqueo de la publicidad serializa solicitudes.
create or replace function public.begin_advertisement_payment(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ad public.advertisements%rowtype;
  v_payment public.advertisement_payments%rowtype;
begin
  select * into v_ad from public.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  if v_ad.status not in ('draft', 'expired', 'cancelled') then raise exception 'advertisement_not_payable'; end if;
  if exists (select 1 from public.advertisement_payments where advertisement_id = p_ad_id and status = 'pending') then
    raise exception 'advertisement_payment_pending';
  end if;
  -- No inferir si una publicidad con historial ambiguo ya fue pagada.
  if v_ad.current_payment_id is null and exists (select 1 from public.advertisement_payments where advertisement_id = p_ad_id) then
    raise exception 'advertisement_payment_needs_review';
  end if;
  insert into public.advertisement_payments(advertisement_id, user_id, amount, currency)
    values (p_ad_id, p_user_id, 5000, 'ARS') returning * into v_payment;
  update public.advertisements set current_payment_id = v_payment.id, status = 'awaiting_payment' where id = p_ad_id;
  return jsonb_build_object('payment_id', v_payment.id, 'brand_name', v_ad.brand_name);
end;
$$;

-- Pago y publicidad se bloquean en el mismo orden que la reserva.
create or replace function public.apply_advertisement_payment(
  p_record_id uuid, p_payment_id text, p_status text, p_detail text,
  p_amount numeric, p_currency text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ad_id uuid;
  v_ad public.advertisements%rowtype;
  v_payment public.advertisement_payments%rowtype;
  v_status text;
  v_attempt public.advertisement_payment_attempts%rowtype;
begin
  select advertisement_id into v_ad_id from public.advertisement_payments where id = p_record_id;
  if not found then raise exception 'advertisement_payment_not_found'; end if;
  select * into v_ad from public.advertisements where id = v_ad_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  select * into v_payment from public.advertisement_payments where id = p_record_id for update;
  if not found or v_payment.user_id <> v_ad.user_id then raise exception 'advertisement_payment_invalid'; end if;
  if coalesce(p_payment_id, '') = '' or p_amount is null or p_amount <> v_payment.amount or p_currency is distinct from v_payment.currency then
    raise exception 'advertisement_payment_mismatch';
  end if;
  if v_ad.current_payment_id is null then raise exception 'advertisement_payment_needs_review'; end if;
  if coalesce(p_status, '') = '' then raise exception 'advertisement_payment_status_missing'; end if;
  -- Cada identificador remoto pertenece a un solo comprobante; no se reasigna.
  insert into public.advertisement_payment_attempts(payment_id, advertisement_payment_id, status, status_detail)
    values (p_payment_id, p_record_id, p_status, p_detail)
    on conflict (payment_id) do nothing;
  select * into v_attempt from public.advertisement_payment_attempts where payment_id = p_payment_id for update;
  if v_attempt.advertisement_payment_id <> p_record_id then raise exception 'advertisement_payment_id_conflict'; end if;
  -- Un evento viejo no puede deshacer una aprobación o devolución del intento.
  if (v_attempt.status in ('refunded', 'charged_back') and p_status not in ('refunded', 'charged_back'))
     or (v_attempt.status = 'approved' and p_status not in ('approved', 'refunded', 'charged_back')) then
    return jsonb_build_object('ok', true, 'advertisement_status', v_ad.status);
  end if;
  update public.advertisement_payment_attempts set status = p_status, status_detail = p_detail, updated_at = now()
    where payment_id = p_payment_id;
  -- Si otro intento ya acreditó el ciclo, conservarlo y registrar anomalías.
  if v_payment.status in ('approved', 'refunded') and v_payment.payment_id is distinct from p_payment_id then
    if p_status = 'approved' then
      return jsonb_build_object('ok', false, 'error', 'multiple_approved_payments', 'advertisement_status', v_ad.status);
    end if;
    return jsonb_build_object('ok', true, 'advertisement_status', v_ad.status);
  end if;
  if v_payment.status = 'refunded' and p_status not in ('refunded', 'charged_back') then
    return jsonb_build_object('ok', true, 'advertisement_status', v_ad.status);
  end if;
  if v_payment.status = 'approved' and p_status not in ('approved', 'refunded', 'charged_back') then
    return jsonb_build_object('ok', true, 'advertisement_status', v_ad.status);
  end if;
  -- Un rechazo individual no cierra el ciclo: Checkout Pro puede aceptar otro intento.
  v_status := case when p_status in ('refunded', 'charged_back') then 'refunded'
    when p_status = 'approved' then 'approved' else 'pending' end;
  update public.advertisement_payments set status = v_status,
    payment_id = case when v_status in ('approved', 'refunded') then p_payment_id else null end,
    payment_status = p_status, payment_detail = p_detail,
    approved_at = case when v_status = 'approved' then coalesce(approved_at, now()) else approved_at end
    where id = p_record_id;
  if v_ad.current_payment_id = p_record_id then
    if v_status = 'approved' and v_ad.status in ('draft', 'awaiting_payment') then
      update public.advertisements set status = case when image_url is null then 'paid_pending_material' else 'pending_review' end,
        review_note = null, reviewed_at = null, reviewed_by = null where id = v_ad.id returning * into v_ad;
    elsif v_status = 'refunded' and v_ad.status <> 'cancelled' then
      update public.advertisements set status = 'cancelled' where id = v_ad.id returning * into v_ad;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'advertisement_status', v_ad.status);
end;
$$;

revoke all on function public.begin_advertisement_payment(uuid,uuid) from public, anon, authenticated;
grant execute on function public.begin_advertisement_payment(uuid,uuid) to service_role;
revoke all on function public.apply_advertisement_payment(uuid,text,text,text,numeric,text) from public, anon, authenticated;
grant execute on function public.apply_advertisement_payment(uuid,text,text,text,numeric,text) to service_role;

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
  -- Confirmar que sólo el backend puede ejecutar las funciones sensibles.
  if has_function_privilege('anon', 'public.begin_advertisement_payment(uuid,uuid)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.begin_advertisement_payment(uuid,uuid)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.begin_advertisement_payment(uuid,uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.apply_advertisement_payment(uuid,text,text,text,numeric,text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.apply_advertisement_payment(uuid,text,text,text,numeric,text)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.apply_advertisement_payment(uuid,text,text,text,numeric,text)', 'EXECUTE') then
    raise exception 'Permisos RPC incorrectos';
  end if;
  -- Los IDs y estados de intentos sólo deben ser accesibles por el servidor.
  if has_table_privilege('anon', 'public.advertisement_payment_attempts', 'SELECT')
    or has_table_privilege('authenticated', 'public.advertisement_payment_attempts', 'SELECT')
    or not has_table_privilege('service_role', 'public.advertisement_payment_attempts', 'SELECT, INSERT, UPDATE') then
    raise exception 'Permisos de intentos incorrectos';
  end if;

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
end;
$$;

-- Este resultado sólo se muestra si el bloque terminó sin excepciones.
select 'Pruebas secuenciales y permisos correctos; se ejecutará ROLLBACK' as resultado;


-- Sin COMMIT: descarta el esquema y los datos de prueba del ensayo.
rollback;
