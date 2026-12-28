-- Soporte incremental de Orders para publicidad. Instalar únicamente tras la auditoría.
-- Las filas antiguas siguen usando Preferences; no se alteran sus comprobantes.
begin;
alter table public.advertisement_payments add column if not exists checkout_kind text not null default 'preference';
alter table public.advertisement_payments add column if not exists mp_order_id text;
-- Se congela la solicitud para reintentar con la misma clave idempotente.
alter table public.advertisement_payments add column if not exists order_request_brand text;
alter table public.advertisement_payments add column if not exists order_request_email text;
alter table public.advertisement_payments add column if not exists order_request_origin text;
create unique index if not exists advertisement_payments_mp_order_id_idx on public.advertisement_payments(mp_order_id) where mp_order_id is not null;

-- La reserva y el retiro bloquean primero la misma publicidad.
create or replace function public.begin_advertisement_order_payment(p_ad_id uuid, p_user_id uuid, p_email text, p_origin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad public.advertisements%rowtype; v_payment public.advertisement_payments%rowtype;
begin
  select * into v_ad from public.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  if v_ad.archived_at is not null or v_ad.retirement_started_at is not null then raise exception 'advertisement_retirement_in_progress'; end if;
  if v_ad.status not in ('draft', 'expired', 'cancelled') then raise exception 'advertisement_not_payable'; end if;
  if exists (select 1 from public.advertisement_payments where advertisement_id = p_ad_id and status = 'pending') then raise exception 'advertisement_payment_pending'; end if;
  if v_ad.current_payment_id is null and exists (select 1 from public.advertisement_payments where advertisement_id = p_ad_id) then raise exception 'advertisement_payment_needs_review'; end if;
  if coalesce(p_email, '') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(p_email) > 254 or coalesce(p_origin, '') !~ '^https://[^/[:space:]]+$' then raise exception 'invalid_order_payer'; end if;
  insert into public.advertisement_payments(advertisement_id, user_id, amount, currency, checkout_kind, order_request_brand, order_request_email, order_request_origin)
    values (p_ad_id, p_user_id, 5000, 'ARS', 'order', v_ad.brand_name, p_email, p_origin) returning * into v_payment;
  update public.advertisements set current_payment_id = v_payment.id, status = 'awaiting_payment' where id = p_ad_id;
  return jsonb_build_object('payment_id', v_payment.id, 'brand_name', v_ad.brand_name);
end;
$$;

-- Guardar la orden aun durante un retiro para poder cancelarla de forma segura.
create or replace function public.save_advertisement_order(p_record_id uuid, p_user_id uuid, p_order_id text, p_checkout_url text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad public.advertisements%rowtype; v_payment public.advertisement_payments%rowtype; v_ad_id uuid;
begin
  select advertisement_id into v_ad_id from public.advertisement_payments where id = p_record_id and user_id = p_user_id;
  if not found then raise exception 'advertisement_payment_not_found'; end if;
  select * into v_ad from public.advertisements where id = v_ad_id and user_id = p_user_id for update;
  select * into v_payment from public.advertisement_payments where id = p_record_id and user_id = p_user_id for update;
  if v_ad.id is null or v_payment.id is null or v_payment.checkout_kind <> 'order' or v_payment.status <> 'pending' or v_ad.current_payment_id is distinct from v_payment.id then raise exception 'advertisement_payment_changed'; end if;
  if coalesce(p_order_id, '') !~ '^[A-Za-z0-9_-]{1,128}$' or coalesce(p_checkout_url, '') = '' then raise exception 'invalid_order'; end if;
  if v_payment.mp_order_id is not null and v_payment.mp_order_id <> p_order_id then raise exception 'advertisement_order_conflict'; end if;
  update public.advertisement_payments set mp_order_id = p_order_id, init_point = p_checkout_url where id = p_record_id;
  return jsonb_build_object('can_open', v_ad.archived_at is null and v_ad.retirement_started_at is null);
end;
$$;

-- El servidor consulta la orden a Mercado Pago y aplica solo estados validados.
create or replace function public.apply_advertisement_order(p_record_id uuid, p_order_id text, p_state text, p_amount numeric, p_currency text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad public.advertisements%rowtype; v_payment public.advertisement_payments%rowtype; v_ad_id uuid; v_status text;
begin
  select advertisement_id into v_ad_id from public.advertisement_payments where id = p_record_id;
  if not found then raise exception 'advertisement_payment_not_found'; end if;
  select * into v_ad from public.advertisements where id = v_ad_id for update;
  select * into v_payment from public.advertisement_payments where id = p_record_id for update;
  if v_ad.id is null or v_payment.id is null or v_payment.user_id <> v_ad.user_id or v_payment.checkout_kind <> 'order' or v_payment.mp_order_id is distinct from p_order_id or coalesce(p_order_id,'') = '' or p_amount is distinct from v_payment.amount or p_currency is distinct from v_payment.currency then raise exception 'advertisement_order_mismatch'; end if;
  if p_state is null or p_state not in ('pending','approved','refunded','canceled','failed') then raise exception 'advertisement_order_state_invalid'; end if;
  if v_payment.status = 'refunded' and p_state <> 'refunded' then return jsonb_build_object('ok',true,'status',v_payment.status); end if;
  if v_payment.status = 'approved' and p_state not in ('approved','refunded') then return jsonb_build_object('ok',true,'status',v_payment.status); end if;
  if v_payment.status in ('cancelled','rejected') and p_state = 'pending' then return jsonb_build_object('ok',true,'status',v_payment.status); end if;
  v_status := case p_state when 'canceled' then 'cancelled' when 'failed' then 'rejected' else p_state end;
  update public.advertisement_payments set status = v_status, payment_status = p_state,
    approved_at = case when v_status = 'approved' then coalesce(approved_at,now()) else approved_at end where id = p_record_id;
  if v_ad.current_payment_id = p_record_id and v_ad.archived_at is null then
    if v_status = 'approved' and v_ad.status in ('draft','awaiting_payment') then
      update public.advertisements set status = case when image_url is null then 'paid_pending_material' else 'pending_review' end, review_note = null, reviewed_at = null, reviewed_by = null where id = v_ad.id;
    elsif v_status = 'refunded' and v_ad.status <> 'cancelled' then
      update public.advertisements set status = 'cancelled' where id = v_ad.id;
    elsif v_status in ('cancelled','rejected') and v_ad.status = 'awaiting_payment' then
      update public.advertisements set status = 'cancelled' where id = v_ad.id;
    end if;
  end if;
  return jsonb_build_object('ok',true,'status',v_status);
end;
$$;

-- La confirmación de cancelación debe estar registrada antes de ocultar el anuncio.
create or replace function public.finish_canceled_advertisement_order(p_ad_id uuid, p_user_id uuid, p_record_id uuid, p_order_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad public.advertisements%rowtype; v_payment public.advertisement_payments%rowtype;
begin
  select * into v_ad from public.advertisements where id = p_ad_id and user_id = p_user_id for update;
  select * into v_payment from public.advertisement_payments where id = p_record_id and advertisement_id = p_ad_id and user_id = p_user_id for update;
  if v_ad.id is null or v_ad.retirement_started_at is null or v_payment.id is null or v_ad.current_payment_id is distinct from v_payment.id or v_payment.checkout_kind <> 'order' or v_payment.mp_order_id is distinct from p_order_id or coalesce(p_order_id,'') = '' or v_payment.status <> 'cancelled' then raise exception 'advertisement_order_not_canceled'; end if;
  update public.advertisements set archived_at = coalesce(archived_at,now()), status = 'cancelled' where id = p_ad_id;
  return jsonb_build_object('id',p_ad_id,'closed',true);
end;
$$;

revoke all on function public.begin_advertisement_order_payment(uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function public.save_advertisement_order(uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function public.apply_advertisement_order(uuid,text,text,numeric,text) from public, anon, authenticated;
revoke all on function public.finish_canceled_advertisement_order(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.begin_advertisement_order_payment(uuid,uuid,text,text) to service_role;
grant execute on function public.save_advertisement_order(uuid,uuid,text,text) to service_role;
grant execute on function public.apply_advertisement_order(uuid,text,text,numeric,text) to service_role;
grant execute on function public.finish_canceled_advertisement_order(uuid,uuid,uuid,text) to service_role;
commit;
