-- ENSAYO AISLADO: no realiza pagos; crea datos ficticios y termina en ROLLBACK.
begin;
create schema ab_retirement_trial;
revoke all on schema ab_retirement_trial from public, anon, authenticated;
create table ab_retirement_trial.advertisements(id uuid primary key,user_id uuid,status text,brand_name text,current_payment_id uuid,archived_at timestamptz,image_url text,review_note text,reviewed_at timestamptz,reviewed_by uuid);
create table ab_retirement_trial.advertisement_payments(id uuid primary key default gen_random_uuid(),advertisement_id uuid,user_id uuid,amount numeric,currency text,status text default 'pending',preference_id text,payment_id text,payment_status text,payment_detail text,approved_at timestamptz);
create table ab_retirement_trial.advertisement_payment_attempts(payment_id text primary key,advertisement_payment_id uuid,status text,status_detail text,updated_at timestamptz default now());
-- Migración propuesta; ejecutar únicamente después de ensayarla y coordinar el despliegue.
-- El bloqueo de publicidad serializa el comienzo del retiro y nuevas reservas.
alter table ab_retirement_trial.advertisements add column if not exists retirement_started_at timestamptz;

create or replace function ab_retirement_trial.begin_advertisement_payment(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_retirement_trial.advertisements%rowtype; v_payment ab_retirement_trial.advertisement_payments%rowtype;
begin
  select * into v_ad from ab_retirement_trial.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  if v_ad.archived_at is not null or v_ad.retirement_started_at is not null then raise exception 'advertisement_retirement_in_progress'; end if;
  if v_ad.status not in ('draft', 'expired', 'cancelled') then raise exception 'advertisement_not_payable'; end if;
  if exists (select 1 from ab_retirement_trial.advertisement_payments where advertisement_id = p_ad_id and status = 'pending') then raise exception 'advertisement_payment_pending'; end if;
  if v_ad.current_payment_id is null and exists (select 1 from ab_retirement_trial.advertisement_payments where advertisement_id = p_ad_id) then raise exception 'advertisement_payment_needs_review'; end if;
  insert into ab_retirement_trial.advertisement_payments(advertisement_id, user_id, amount, currency)
    values (p_ad_id, p_user_id, 5000, 'ARS') returning * into v_payment;
  update ab_retirement_trial.advertisements set current_payment_id = v_payment.id, status = 'awaiting_payment' where id = p_ad_id;
  return jsonb_build_object('payment_id', v_payment.id, 'brand_name', v_ad.brand_name);
end;
$$;

-- El servidor verifica al dueño antes de consultar o alterar un checkout externo.
create or replace function ab_retirement_trial.begin_advertisement_retirement(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_retirement_trial.advertisements%rowtype; v_payment ab_retirement_trial.advertisement_payments%rowtype;
begin
  select * into v_ad from ab_retirement_trial.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  update ab_retirement_trial.advertisements set retirement_started_at = coalesce(retirement_started_at, now()) where id = v_ad.id;
  select * into v_payment from ab_retirement_trial.advertisement_payments
    where advertisement_id = v_ad.id and user_id = p_user_id and status = 'pending' for update;
  if found then
    return jsonb_build_object('payment_id', v_payment.id, 'preference_id', v_payment.preference_id, 'provider_payment_id', v_payment.payment_id);
  end if;
  return jsonb_build_object('payment_id', null);
end;
$$;

-- Solo cierra el comprobante aún pendiente y asociado a la preferencia verificada.
-- Los eventos posteriores de Mercado Pago siguen entrando por la RPC existente.
create or replace function ab_retirement_trial.finish_unpaid_advertisement_retirement(p_ad_id uuid, p_user_id uuid, p_payment_id uuid, p_preference_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_retirement_trial.advertisements%rowtype; v_payment ab_retirement_trial.advertisement_payments%rowtype;
begin
  select * into v_ad from ab_retirement_trial.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found or v_ad.retirement_started_at is null then raise exception 'retirement_not_started'; end if;
  select * into v_payment from ab_retirement_trial.advertisement_payments where id = p_payment_id and advertisement_id = p_ad_id and user_id = p_user_id for update;
  if not found or v_payment.status <> 'pending' or v_payment.preference_id is distinct from p_preference_id or coalesce(p_preference_id, '') = '' or v_payment.payment_id is not null then raise exception 'payment_changed'; end if;
  if exists (select 1 from ab_retirement_trial.advertisement_payment_attempts where advertisement_payment_id = p_payment_id and status not in ('rejected', 'cancelled')) then raise exception 'payment_needs_review'; end if;
  update ab_retirement_trial.advertisement_payments set status = 'cancelled', payment_detail = 'checkout_closed_without_payment' where id = p_payment_id;
  update ab_retirement_trial.advertisements set archived_at = coalesce(archived_at, now()), status = 'cancelled' where id = p_ad_id;
  return jsonb_build_object('id', p_ad_id, 'closed', true);
end;
$$;
revoke all on function ab_retirement_trial.begin_advertisement_payment(uuid,uuid) from public, anon, authenticated;
revoke all on function ab_retirement_trial.begin_advertisement_retirement(uuid,uuid) from public, anon, authenticated;
revoke all on function ab_retirement_trial.finish_unpaid_advertisement_retirement(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function ab_retirement_trial.begin_advertisement_payment(uuid,uuid) to service_role;
grant execute on function ab_retirement_trial.begin_advertisement_retirement(uuid,uuid) to service_role;
grant execute on function ab_retirement_trial.finish_unpaid_advertisement_retirement(uuid,uuid,uuid,text) to service_role;

create or replace function ab_retirement_trial.apply_advertisement_payment(
  p_record_id uuid, p_payment_id text, p_status text, p_detail text,
  p_amount numeric, p_currency text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ad_id uuid;
  v_ad ab_retirement_trial.advertisements%rowtype;
  v_payment ab_retirement_trial.advertisement_payments%rowtype;
  v_status text;
  v_attempt ab_retirement_trial.advertisement_payment_attempts%rowtype;
begin
  select advertisement_id into v_ad_id from ab_retirement_trial.advertisement_payments where id = p_record_id;
  if not found then raise exception 'advertisement_payment_not_found'; end if;
  select * into v_ad from ab_retirement_trial.advertisements where id = v_ad_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  select * into v_payment from ab_retirement_trial.advertisement_payments where id = p_record_id for update;
  if not found or v_payment.user_id <> v_ad.user_id then raise exception 'advertisement_payment_invalid'; end if;
  if coalesce(p_payment_id, '') = '' or p_amount is null or p_amount <> v_payment.amount or p_currency is distinct from v_payment.currency then
    raise exception 'advertisement_payment_mismatch';
  end if;
  if v_ad.current_payment_id is null then raise exception 'advertisement_payment_needs_review'; end if;
  if coalesce(p_status, '') = '' then raise exception 'advertisement_payment_status_missing'; end if;
  -- Cada identificador remoto pertenece a un solo comprobante; no se reasigna.
  insert into ab_retirement_trial.advertisement_payment_attempts(payment_id, advertisement_payment_id, status, status_detail)
    values (p_payment_id, p_record_id, p_status, p_detail)
    on conflict (payment_id) do nothing;
  select * into v_attempt from ab_retirement_trial.advertisement_payment_attempts where payment_id = p_payment_id for update;
  if v_attempt.advertisement_payment_id <> p_record_id then raise exception 'advertisement_payment_id_conflict'; end if;
  -- Un evento viejo no puede deshacer una aprobación o devolución del intento.
  if (v_attempt.status in ('refunded', 'charged_back') and p_status not in ('refunded', 'charged_back'))
     or (v_attempt.status = 'approved' and p_status not in ('approved', 'refunded', 'charged_back')) then
    return jsonb_build_object('ok', true, 'advertisement_status', v_ad.status);
  end if;
  update ab_retirement_trial.advertisement_payment_attempts set status = p_status, status_detail = p_detail, updated_at = now()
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
  update ab_retirement_trial.advertisement_payments set status = v_status,
    payment_id = case when v_status in ('approved', 'refunded') then p_payment_id else null end,
    payment_status = p_status, payment_detail = p_detail,
    approved_at = case when v_status = 'approved' then coalesce(approved_at, now()) else approved_at end
    where id = p_record_id;
  if v_ad.current_payment_id = p_record_id then
    if v_status = 'approved' and v_ad.status in ('draft', 'awaiting_payment') then
      update ab_retirement_trial.advertisements set status = case when image_url is null then 'paid_pending_material' else 'pending_review' end,
        review_note = null, reviewed_at = null, reviewed_by = null where id = v_ad.id returning * into v_ad;
    elsif v_status = 'refunded' and v_ad.status <> 'cancelled' then
      update ab_retirement_trial.advertisements set status = 'cancelled' where id = v_ad.id returning * into v_ad;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'advertisement_status', v_ad.status);
end;
$$;
do $$
declare a uuid := gen_random_uuid(); u uuid := gen_random_uuid(); p uuid := gen_random_uuid();
begin
  insert into ab_retirement_trial.advertisements(id,user_id,brand_name,status,current_payment_id) values(a,u,'Prueba aislada','awaiting_payment',p);
  insert into ab_retirement_trial.advertisement_payments(id,advertisement_id,user_id,amount,currency,preference_id) values(p,a,u,5000,'ARS','preferencia-ficticia');
  perform ab_retirement_trial.begin_advertisement_retirement(a,u);
  begin
    perform ab_retirement_trial.begin_advertisement_payment(a,u);
    raise exception 'reserva_no_bloqueada';
  exception when others then
    if sqlerrm <> 'advertisement_retirement_in_progress' then raise; end if;
  end;
  insert into ab_retirement_trial.advertisement_payment_attempts(payment_id,advertisement_payment_id,status) values('pago-ficticio',p,'approved');
  begin
    perform ab_retirement_trial.finish_unpaid_advertisement_retirement(a,u,p,'preferencia-ficticia');
    raise exception 'pago_aprobado_no_bloqueado';
  exception when others then
    if sqlerrm <> 'payment_needs_review' then raise; end if;
  end;
  update ab_retirement_trial.advertisement_payment_attempts set status='cancelled' where payment_id='pago-ficticio';
  perform ab_retirement_trial.finish_unpaid_advertisement_retirement(a,u,p,'preferencia-ficticia');
  perform ab_retirement_trial.apply_advertisement_payment(p,'pago-tardio','approved',null,5000,'ARS');
  if not exists(select 1 from ab_retirement_trial.advertisements ad join ab_retirement_trial.advertisement_payments pay on pay.id=p where ad.id=a and ad.archived_at is not null and pay.status='approved') then raise exception 'aprobacion_tardia_perdida'; end if;
end $$;
select 'Ensayo secuencial correcto; se ejecutará ROLLBACK' as resultado;
rollback;
