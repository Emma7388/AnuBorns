-- PRUEBA AISLADA: no contacta Mercado Pago y finaliza en ROLLBACK.
begin;
create schema ab_orders_dry_trial;
revoke all on schema ab_orders_dry_trial from public,anon,authenticated;
create table ab_orders_dry_trial.advertisements(id uuid primary key,user_id uuid,status text,brand_name text,current_payment_id uuid,archived_at timestamptz,image_url text,review_note text,reviewed_at timestamptz,reviewed_by uuid);
create table ab_orders_dry_trial.advertisement_payments(id uuid primary key default gen_random_uuid(),advertisement_id uuid,user_id uuid,amount numeric,currency text,status text default 'pending',preference_id text,payment_id text,payment_status text,payment_detail text,approved_at timestamptz,init_point text);
create table ab_orders_dry_trial.advertisement_payment_attempts(payment_id text primary key,advertisement_payment_id uuid,status text);
-- Este comprobante anterior confirma que Preferences conserva su tipo.
insert into ab_orders_dry_trial.advertisement_payments(id,advertisement_id,user_id,amount,currency) values('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333',5000,'ARS');
-- Migración propuesta; ejecutar únicamente después de ensayarla y coordinar el despliegue.
-- El bloqueo de publicidad serializa el comienzo del retiro y nuevas reservas.
alter table ab_orders_dry_trial.advertisements add column if not exists retirement_started_at timestamptz;

create or replace function ab_orders_dry_trial.begin_advertisement_payment(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_orders_dry_trial.advertisements%rowtype; v_payment ab_orders_dry_trial.advertisement_payments%rowtype;
begin
  select * into v_ad from ab_orders_dry_trial.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  if v_ad.archived_at is not null or v_ad.retirement_started_at is not null then raise exception 'advertisement_retirement_in_progress'; end if;
  if v_ad.status not in ('draft', 'expired', 'cancelled') then raise exception 'advertisement_not_payable'; end if;
  if exists (select 1 from ab_orders_dry_trial.advertisement_payments where advertisement_id = p_ad_id and status = 'pending') then raise exception 'advertisement_payment_pending'; end if;
  if v_ad.current_payment_id is null and exists (select 1 from ab_orders_dry_trial.advertisement_payments where advertisement_id = p_ad_id) then raise exception 'advertisement_payment_needs_review'; end if;
  insert into ab_orders_dry_trial.advertisement_payments(advertisement_id, user_id, amount, currency)
    values (p_ad_id, p_user_id, 5000, 'ARS') returning * into v_payment;
  update ab_orders_dry_trial.advertisements set current_payment_id = v_payment.id, status = 'awaiting_payment' where id = p_ad_id;
  return jsonb_build_object('payment_id', v_payment.id, 'brand_name', v_ad.brand_name);
end;
$$;

-- El servidor verifica al dueño antes de consultar o alterar un checkout externo.
create or replace function ab_orders_dry_trial.begin_advertisement_retirement(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_orders_dry_trial.advertisements%rowtype; v_payment ab_orders_dry_trial.advertisement_payments%rowtype;
begin
  select * into v_ad from ab_orders_dry_trial.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  update ab_orders_dry_trial.advertisements set retirement_started_at = coalesce(retirement_started_at, now()) where id = v_ad.id;
  select * into v_payment from ab_orders_dry_trial.advertisement_payments
    where advertisement_id = v_ad.id and user_id = p_user_id and status = 'pending' for update;
  if found then
    return jsonb_build_object('payment_id', v_payment.id, 'preference_id', v_payment.preference_id, 'provider_payment_id', v_payment.payment_id);
  end if;
  return jsonb_build_object('payment_id', null);
end;
$$;

-- Solo cierra el comprobante aún pendiente y asociado a la preferencia verificada.
-- Los eventos posteriores de Mercado Pago siguen entrando por la RPC existente.
create or replace function ab_orders_dry_trial.finish_unpaid_advertisement_retirement(p_ad_id uuid, p_user_id uuid, p_payment_id uuid, p_preference_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_orders_dry_trial.advertisements%rowtype; v_payment ab_orders_dry_trial.advertisement_payments%rowtype;
begin
  select * into v_ad from ab_orders_dry_trial.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found or v_ad.retirement_started_at is null then raise exception 'retirement_not_started'; end if;
  select * into v_payment from ab_orders_dry_trial.advertisement_payments where id = p_payment_id and advertisement_id = p_ad_id and user_id = p_user_id for update;
  if not found or v_payment.status <> 'pending' or v_payment.preference_id is distinct from p_preference_id or coalesce(p_preference_id, '') = '' or v_payment.payment_id is not null then raise exception 'payment_changed'; end if;
  if exists (select 1 from ab_orders_dry_trial.advertisement_payment_attempts where advertisement_payment_id = p_payment_id and status not in ('rejected', 'cancelled')) then raise exception 'payment_needs_review'; end if;
  update ab_orders_dry_trial.advertisement_payments set status = 'cancelled', payment_detail = 'checkout_closed_without_payment' where id = p_payment_id;
  update ab_orders_dry_trial.advertisements set archived_at = coalesce(archived_at, now()), status = 'cancelled' where id = p_ad_id;
  return jsonb_build_object('id', p_ad_id, 'closed', true);
end;
$$;
revoke all on function ab_orders_dry_trial.begin_advertisement_payment(uuid,uuid) from public, anon, authenticated;
revoke all on function ab_orders_dry_trial.begin_advertisement_retirement(uuid,uuid) from public, anon, authenticated;
revoke all on function ab_orders_dry_trial.finish_unpaid_advertisement_retirement(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function ab_orders_dry_trial.begin_advertisement_payment(uuid,uuid) to service_role;
grant execute on function ab_orders_dry_trial.begin_advertisement_retirement(uuid,uuid) to service_role;
grant execute on function ab_orders_dry_trial.finish_unpaid_advertisement_retirement(uuid,uuid,uuid,text) to service_role;
-- Soporte incremental de Orders para publicidad. Instalar únicamente tras la auditoría.
-- Las filas antiguas siguen usando Preferences; no se alteran sus comprobantes.
alter table ab_orders_dry_trial.advertisement_payments add column if not exists checkout_kind text not null default 'preference';
alter table ab_orders_dry_trial.advertisement_payments add column if not exists mp_order_id text;
-- Se congela la solicitud para reintentar con la misma clave idempotente.
alter table ab_orders_dry_trial.advertisement_payments add column if not exists order_request_brand text;
alter table ab_orders_dry_trial.advertisement_payments add column if not exists order_request_email text;
alter table ab_orders_dry_trial.advertisement_payments add column if not exists order_request_origin text;
create unique index if not exists advertisement_payments_mp_order_id_idx on ab_orders_dry_trial.advertisement_payments(mp_order_id) where mp_order_id is not null;

-- La reserva y el retiro bloquean primero la misma publicidad.
create or replace function ab_orders_dry_trial.begin_advertisement_order_payment(p_ad_id uuid, p_user_id uuid, p_email text, p_origin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_orders_dry_trial.advertisements%rowtype; v_payment ab_orders_dry_trial.advertisement_payments%rowtype;
begin
  select * into v_ad from ab_orders_dry_trial.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  if v_ad.archived_at is not null or v_ad.retirement_started_at is not null then raise exception 'advertisement_retirement_in_progress'; end if;
  if v_ad.status not in ('draft', 'expired', 'cancelled') then raise exception 'advertisement_not_payable'; end if;
  if exists (select 1 from ab_orders_dry_trial.advertisement_payments where advertisement_id = p_ad_id and status = 'pending') then raise exception 'advertisement_payment_pending'; end if;
  if v_ad.current_payment_id is null and exists (select 1 from ab_orders_dry_trial.advertisement_payments where advertisement_id = p_ad_id) then raise exception 'advertisement_payment_needs_review'; end if;
  if coalesce(p_email, '') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(p_email) > 254 or coalesce(p_origin, '') !~ '^https://[^/[:space:]]+$' then raise exception 'invalid_order_payer'; end if;
  insert into ab_orders_dry_trial.advertisement_payments(advertisement_id, user_id, amount, currency, checkout_kind, order_request_brand, order_request_email, order_request_origin)
    values (p_ad_id, p_user_id, 5000, 'ARS', 'order', v_ad.brand_name, p_email, p_origin) returning * into v_payment;
  update ab_orders_dry_trial.advertisements set current_payment_id = v_payment.id, status = 'awaiting_payment' where id = p_ad_id;
  return jsonb_build_object('payment_id', v_payment.id, 'brand_name', v_ad.brand_name);
end;
$$;

-- Guardar la orden aun durante un retiro para poder cancelarla de forma segura.
create or replace function ab_orders_dry_trial.save_advertisement_order(p_record_id uuid, p_user_id uuid, p_order_id text, p_checkout_url text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_orders_dry_trial.advertisements%rowtype; v_payment ab_orders_dry_trial.advertisement_payments%rowtype; v_ad_id uuid;
begin
  select advertisement_id into v_ad_id from ab_orders_dry_trial.advertisement_payments where id = p_record_id and user_id = p_user_id;
  if not found then raise exception 'advertisement_payment_not_found'; end if;
  select * into v_ad from ab_orders_dry_trial.advertisements where id = v_ad_id and user_id = p_user_id for update;
  select * into v_payment from ab_orders_dry_trial.advertisement_payments where id = p_record_id and user_id = p_user_id for update;
  if v_ad.id is null or v_payment.id is null or v_payment.checkout_kind <> 'order' or v_payment.status <> 'pending' or v_ad.current_payment_id is distinct from v_payment.id then raise exception 'advertisement_payment_changed'; end if;
  if coalesce(p_order_id, '') !~ '^[A-Za-z0-9_-]{1,128}$' or coalesce(p_checkout_url, '') = '' then raise exception 'invalid_order'; end if;
  if v_payment.mp_order_id is not null and v_payment.mp_order_id <> p_order_id then raise exception 'advertisement_order_conflict'; end if;
  update ab_orders_dry_trial.advertisement_payments set mp_order_id = p_order_id, init_point = p_checkout_url where id = p_record_id;
  return jsonb_build_object('can_open', v_ad.archived_at is null and v_ad.retirement_started_at is null);
end;
$$;

-- El servidor consulta la orden a Mercado Pago y aplica solo estados validados.
create or replace function ab_orders_dry_trial.apply_advertisement_order(p_record_id uuid, p_order_id text, p_state text, p_amount numeric, p_currency text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_orders_dry_trial.advertisements%rowtype; v_payment ab_orders_dry_trial.advertisement_payments%rowtype; v_ad_id uuid; v_status text;
begin
  select advertisement_id into v_ad_id from ab_orders_dry_trial.advertisement_payments where id = p_record_id;
  if not found then raise exception 'advertisement_payment_not_found'; end if;
  select * into v_ad from ab_orders_dry_trial.advertisements where id = v_ad_id for update;
  select * into v_payment from ab_orders_dry_trial.advertisement_payments where id = p_record_id for update;
  if v_ad.id is null or v_payment.id is null or v_payment.user_id <> v_ad.user_id or v_payment.checkout_kind <> 'order' or v_payment.mp_order_id is distinct from p_order_id or coalesce(p_order_id,'') = '' or p_amount is distinct from v_payment.amount or p_currency is distinct from v_payment.currency then raise exception 'advertisement_order_mismatch'; end if;
  if p_state is null or p_state not in ('pending','approved','refunded','canceled','failed') then raise exception 'advertisement_order_state_invalid'; end if;
  if v_payment.status = 'refunded' and p_state <> 'refunded' then return jsonb_build_object('ok',true,'status',v_payment.status); end if;
  if v_payment.status = 'approved' and p_state not in ('approved','refunded') then return jsonb_build_object('ok',true,'status',v_payment.status); end if;
  if v_payment.status in ('cancelled','rejected') and p_state = 'pending' then return jsonb_build_object('ok',true,'status',v_payment.status); end if;
  v_status := case p_state when 'canceled' then 'cancelled' when 'failed' then 'rejected' else p_state end;
  update ab_orders_dry_trial.advertisement_payments set status = v_status, payment_status = p_state,
    approved_at = case when v_status = 'approved' then coalesce(approved_at,now()) else approved_at end where id = p_record_id;
  if v_ad.current_payment_id = p_record_id and v_ad.archived_at is null then
    if v_status = 'approved' and v_ad.status in ('draft','awaiting_payment') then
      update ab_orders_dry_trial.advertisements set status = case when image_url is null then 'paid_pending_material' else 'pending_review' end, review_note = null, reviewed_at = null, reviewed_by = null where id = v_ad.id;
    elsif v_status = 'refunded' and v_ad.status <> 'cancelled' then
      update ab_orders_dry_trial.advertisements set status = 'cancelled' where id = v_ad.id;
    elsif v_status in ('cancelled','rejected') and v_ad.status = 'awaiting_payment' then
      update ab_orders_dry_trial.advertisements set status = 'cancelled' where id = v_ad.id;
    end if;
  end if;
  return jsonb_build_object('ok',true,'status',v_status);
end;
$$;

-- La confirmación de cancelación debe estar registrada antes de ocultar el anuncio.
create or replace function ab_orders_dry_trial.finish_canceled_advertisement_order(p_ad_id uuid, p_user_id uuid, p_record_id uuid, p_order_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad ab_orders_dry_trial.advertisements%rowtype; v_payment ab_orders_dry_trial.advertisement_payments%rowtype;
begin
  select * into v_ad from ab_orders_dry_trial.advertisements where id = p_ad_id and user_id = p_user_id for update;
  select * into v_payment from ab_orders_dry_trial.advertisement_payments where id = p_record_id and advertisement_id = p_ad_id and user_id = p_user_id for update;
  if v_ad.id is null or v_ad.retirement_started_at is null or v_payment.id is null or v_ad.current_payment_id is distinct from v_payment.id or v_payment.checkout_kind <> 'order' or v_payment.mp_order_id is distinct from p_order_id or coalesce(p_order_id,'') = '' or v_payment.status <> 'cancelled' then raise exception 'advertisement_order_not_canceled'; end if;
  update ab_orders_dry_trial.advertisements set archived_at = coalesce(archived_at,now()), status = 'cancelled' where id = p_ad_id;
  return jsonb_build_object('id',p_ad_id,'closed',true);
end;
$$;

revoke all on function ab_orders_dry_trial.begin_advertisement_order_payment(uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function ab_orders_dry_trial.save_advertisement_order(uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function ab_orders_dry_trial.apply_advertisement_order(uuid,text,text,numeric,text) from public, anon, authenticated;
revoke all on function ab_orders_dry_trial.finish_canceled_advertisement_order(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function ab_orders_dry_trial.begin_advertisement_order_payment(uuid,uuid,text,text) to service_role;
grant execute on function ab_orders_dry_trial.save_advertisement_order(uuid,uuid,text,text) to service_role;
grant execute on function ab_orders_dry_trial.apply_advertisement_order(uuid,text,text,numeric,text) to service_role;
grant execute on function ab_orders_dry_trial.finish_canceled_advertisement_order(uuid,uuid,uuid,text) to service_role;

do $$
declare a uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); p uuid; b uuid:=gen_random_uuid(); q uuid; r uuid; s text;
begin
  if (select checkout_kind from ab_orders_dry_trial.advertisement_payments where id='11111111-1111-4111-8111-111111111111') <> 'preference' then raise exception 'legacy_modificado'; end if;
  insert into ab_orders_dry_trial.advertisements(id,user_id,brand_name,status) values(a,u,'Ensayo','draft');
  p:=(ab_orders_dry_trial.begin_advertisement_order_payment(a,u,'test@example.invalid','https://example.invalid')->>'payment_id')::uuid;
  perform ab_orders_dry_trial.save_advertisement_order(p,u,'ORDTEST','https://example.invalid');
  perform ab_orders_dry_trial.save_advertisement_order(p,u,'ORDTEST','https://example.invalid');
  begin perform ab_orders_dry_trial.save_advertisement_order(p,u,'ORDOTHER','https://example.invalid'); raise exception 'orden_conflictiva'; exception when others then if sqlerrm <> 'advertisement_order_conflict' then raise; end if; end;
  perform ab_orders_dry_trial.begin_advertisement_retirement(a,u);
  begin perform ab_orders_dry_trial.begin_advertisement_order_payment(a,u,'test@example.invalid','https://example.invalid'); raise exception 'reserva_no_bloqueada'; exception when others then if sqlerrm <> 'advertisement_retirement_in_progress' then raise; end if; end;
  perform ab_orders_dry_trial.apply_advertisement_order(p,'ORDTEST','canceled',5000,'ARS');
  perform ab_orders_dry_trial.finish_canceled_advertisement_order(a,u,p,'ORDTEST');
  perform ab_orders_dry_trial.apply_advertisement_order(p,'ORDTEST','approved',5000,'ARS');
  perform ab_orders_dry_trial.apply_advertisement_order(p,'ORDTEST','pending',5000,'ARS');
  select status into s from ab_orders_dry_trial.advertisement_payments where id=p;
  if s <> 'approved' or not exists(select 1 from ab_orders_dry_trial.advertisements where id=a and archived_at is not null) then raise exception 'pago_tardio_perdido'; end if;
  perform ab_orders_dry_trial.apply_advertisement_order(p,'ORDTEST','refunded',5000,'ARS');
  perform ab_orders_dry_trial.apply_advertisement_order(p,'ORDTEST','approved',5000,'ARS');
  select status into s from ab_orders_dry_trial.advertisement_payments where id=p; if s <> 'refunded' then raise exception 'reembolso_perdido'; end if;
  insert into ab_orders_dry_trial.advertisements(id,user_id,brand_name,status) values(b,u,'Reintento','draft');
  q:=(ab_orders_dry_trial.begin_advertisement_order_payment(b,u,'test@example.invalid','https://example.invalid')->>'payment_id')::uuid;
  perform ab_orders_dry_trial.save_advertisement_order(q,u,'ORDFAILED','https://example.invalid');
  perform ab_orders_dry_trial.apply_advertisement_order(q,'ORDFAILED','failed',5000,'ARS');
  r:=(ab_orders_dry_trial.begin_advertisement_order_payment(b,u,'test@example.invalid','https://example.invalid')->>'payment_id')::uuid;
  if r=q then raise exception 'reintento_no_creado'; end if;
  if has_function_privilege('anon','ab_orders_dry_trial.apply_advertisement_order(uuid,text,text,numeric,text)','EXECUTE') or has_function_privilege('authenticated','ab_orders_dry_trial.apply_advertisement_order(uuid,text,text,numeric,text)','EXECUTE') or not has_function_privilege('service_role','ab_orders_dry_trial.apply_advertisement_order(uuid,text,text,numeric,text)','EXECUTE') then raise exception 'permisos_invalidos'; end if;
end $$;
select 'Ensayo de Orders correcto; se ejecutará ROLLBACK' as resultado;
rollback;
