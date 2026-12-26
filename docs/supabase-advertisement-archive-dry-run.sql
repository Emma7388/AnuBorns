-- ENSAYO AISLADO: datos ficticios, sin pagos externos. Termina en ROLLBACK.
begin;
create schema ab_ad_archive_trial;
revoke all on schema ab_ad_archive_trial from public, anon, authenticated;
create table ab_ad_archive_trial.advertisements(id uuid primary key,user_id uuid not null,status text not null,brand_name text,current_payment_id uuid,image_url text,review_note text,reviewed_at timestamptz,reviewed_by uuid);
create table ab_ad_archive_trial.advertisement_payments(id uuid primary key default gen_random_uuid(),advertisement_id uuid,user_id uuid,amount numeric,currency text,status text default 'pending',payment_id text,payment_status text,payment_detail text,approved_at timestamptz);
create table ab_ad_archive_trial.advertisement_payment_attempts(payment_id text primary key,advertisement_payment_id uuid,status text,status_detail text,updated_at timestamptz default now());
-- Retiro lógico de publicidad: conserva comprobantes y no cancela pagos en MP.
-- Aplicar solo después de ensayar y coordinar el código compatible.
alter table ab_ad_archive_trial.advertisements add column if not exists archived_at timestamptz;

-- La misma fila serializa retiro y reserva para impedir nuevos ciclos tras el retiro.
create or replace function ab_ad_archive_trial.archive_advertisement(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_ad_archive_trial.advertisements%rowtype;
begin
  select * into v_ad from ab_ad_archive_trial.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  if v_ad.archived_at is null then
    update ab_ad_archive_trial.advertisements set archived_at = now() where id = v_ad.id returning * into v_ad;
  end if;
  return jsonb_build_object('id',v_ad.id,'archived_at',v_ad.archived_at,'status',v_ad.status);
end;
$$;

-- Conserva la reserva atómica existente y agrega el control del retiro.
create or replace function ab_ad_archive_trial.begin_advertisement_payment(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_ad_archive_trial.advertisements%rowtype; v_payment ab_ad_archive_trial.advertisement_payments%rowtype;
begin
  select * into v_ad from ab_ad_archive_trial.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  if v_ad.archived_at is not null then raise exception 'advertisement_archived'; end if;
  if v_ad.status not in ('draft', 'expired', 'cancelled') then raise exception 'advertisement_not_payable'; end if;
  if exists (select 1 from ab_ad_archive_trial.advertisement_payments where advertisement_id = p_ad_id and status = 'pending') then raise exception 'advertisement_payment_pending'; end if;
  if v_ad.current_payment_id is null and exists (select 1 from ab_ad_archive_trial.advertisement_payments where advertisement_id = p_ad_id) then raise exception 'advertisement_payment_needs_review'; end if;
  insert into ab_ad_archive_trial.advertisement_payments(advertisement_id, user_id, amount, currency)
    values (p_ad_id, p_user_id, 5000, 'ARS') returning * into v_payment;
  update ab_ad_archive_trial.advertisements set current_payment_id = v_payment.id, status = 'awaiting_payment' where id = p_ad_id;
  return jsonb_build_object('payment_id', v_payment.id, 'brand_name', v_ad.brand_name);
end;
$$;
revoke all on function ab_ad_archive_trial.archive_advertisement(uuid,uuid) from public, anon, authenticated;
grant execute on function ab_ad_archive_trial.archive_advertisement(uuid,uuid) to service_role;
revoke all on function ab_ad_archive_trial.begin_advertisement_payment(uuid,uuid) from public, anon, authenticated;
grant execute on function ab_ad_archive_trial.begin_advertisement_payment(uuid,uuid) to service_role;

create or replace function ab_ad_archive_trial.apply_advertisement_payment(
  p_record_id uuid, p_payment_id text, p_status text, p_detail text,
  p_amount numeric, p_currency text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ad_id uuid;
  v_ad ab_ad_archive_trial.advertisements%rowtype;
  v_payment ab_ad_archive_trial.advertisement_payments%rowtype;
  v_status text;
  v_attempt ab_ad_archive_trial.advertisement_payment_attempts%rowtype;
begin
  select advertisement_id into v_ad_id from ab_ad_archive_trial.advertisement_payments where id = p_record_id;
  if not found then raise exception 'advertisement_payment_not_found'; end if;
  select * into v_ad from ab_ad_archive_trial.advertisements where id = v_ad_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  select * into v_payment from ab_ad_archive_trial.advertisement_payments where id = p_record_id for update;
  if not found or v_payment.user_id <> v_ad.user_id then raise exception 'advertisement_payment_invalid'; end if;
  if coalesce(p_payment_id, '') = '' or p_amount is null or p_amount <> v_payment.amount or p_currency is distinct from v_payment.currency then
    raise exception 'advertisement_payment_mismatch';
  end if;
  if v_ad.current_payment_id is null then raise exception 'advertisement_payment_needs_review'; end if;
  if coalesce(p_status, '') = '' then raise exception 'advertisement_payment_status_missing'; end if;
  -- Cada identificador remoto pertenece a un solo comprobante; no se reasigna.
  insert into ab_ad_archive_trial.advertisement_payment_attempts(payment_id, advertisement_payment_id, status, status_detail)
    values (p_payment_id, p_record_id, p_status, p_detail)
    on conflict (payment_id) do nothing;
  select * into v_attempt from ab_ad_archive_trial.advertisement_payment_attempts where payment_id = p_payment_id for update;
  if v_attempt.advertisement_payment_id <> p_record_id then raise exception 'advertisement_payment_id_conflict'; end if;
  -- Un evento viejo no puede deshacer una aprobación o devolución del intento.
  if (v_attempt.status in ('refunded', 'charged_back') and p_status not in ('refunded', 'charged_back'))
     or (v_attempt.status = 'approved' and p_status not in ('approved', 'refunded', 'charged_back')) then
    return jsonb_build_object('ok', true, 'advertisement_status', v_ad.status);
  end if;
  update ab_ad_archive_trial.advertisement_payment_attempts set status = p_status, status_detail = p_detail, updated_at = now()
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
  update ab_ad_archive_trial.advertisement_payments set status = v_status,
    payment_id = case when v_status in ('approved', 'refunded') then p_payment_id else null end,
    payment_status = p_status, payment_detail = p_detail,
    approved_at = case when v_status = 'approved' then coalesce(approved_at, now()) else approved_at end
    where id = p_record_id;
  if v_ad.current_payment_id = p_record_id then
    if v_status = 'approved' and v_ad.status in ('draft', 'awaiting_payment') then
      update ab_ad_archive_trial.advertisements set status = case when image_url is null then 'paid_pending_material' else 'pending_review' end,
        review_note = null, reviewed_at = null, reviewed_by = null where id = v_ad.id returning * into v_ad;
    elsif v_status = 'refunded' and v_ad.status <> 'cancelled' then
      update ab_ad_archive_trial.advertisements set status = 'cancelled' where id = v_ad.id returning * into v_ad;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'advertisement_status', v_ad.status);
end;
$$;

do $$
declare v_first jsonb; v_second jsonb; v_count integer; v_status text;
begin
  insert into ab_ad_archive_trial.advertisements(id,user_id,status,brand_name,current_payment_id)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','awaiting_payment','Prueba ficticia','dddddddd-dddd-4ddd-8ddd-dddddddddddd');
  insert into ab_ad_archive_trial.advertisement_payments(id,advertisement_id,user_id,amount,currency)
    values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',5000,'ARS');
  begin
    perform ab_ad_archive_trial.archive_advertisement('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    raise exception 'Se permitió retirar una publicidad ajena';
  exception when raise_exception then if sqlerrm <> 'advertisement_not_found' then raise; end if; end;
  v_first := ab_ad_archive_trial.archive_advertisement('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  v_second := ab_ad_archive_trial.archive_advertisement('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  if v_first->>'archived_at' <> v_second->>'archived_at' then raise exception 'Retiro duplicado no idempotente'; end if;
  begin
    perform ab_ad_archive_trial.begin_advertisement_payment('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    raise exception 'Se permitió pagar publicidad retirada';
  exception when raise_exception then if sqlerrm <> 'advertisement_archived' then raise; end if; end;
  perform ab_ad_archive_trial.apply_advertisement_payment('dddddddd-dddd-4ddd-8ddd-dddddddddddd','pago-ficticio','approved',null,5000,'ARS');
  select status into v_status from ab_ad_archive_trial.advertisement_payments where id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  if v_status <> 'approved' then raise exception 'El pago tardío no quedó registrado'; end if;
  -- Aunque una actualización cambiara el estado, el retiro evita la publicación.
  update ab_ad_archive_trial.advertisements set status='approved' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  select count(*) into v_count from ab_ad_archive_trial.advertisements where archived_at is null and status='approved';
  if v_count <> 0 then raise exception 'La publicidad retirada se muestra'; end if;
  if has_function_privilege('anon','ab_ad_archive_trial.archive_advertisement(uuid,uuid)','execute') or has_function_privilege('authenticated','ab_ad_archive_trial.archive_advertisement(uuid,uuid)','execute') or not has_function_privilege('service_role','ab_ad_archive_trial.archive_advertisement(uuid,uuid)','execute') then raise exception 'Permisos incorrectos'; end if;
end;
$$;
rollback;
select 'Ensayo de retiro correcto; cambios revertidos' as resultado;
