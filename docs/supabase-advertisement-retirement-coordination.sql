-- Migración propuesta; ejecutar únicamente después de ensayarla y coordinar el despliegue.
-- El bloqueo de publicidad serializa el comienzo del retiro y nuevas reservas.
begin;
alter table public.advertisements add column if not exists retirement_started_at timestamptz;

create or replace function public.begin_advertisement_payment(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad public.advertisements%rowtype; v_payment public.advertisement_payments%rowtype;
begin
  select * into v_ad from public.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  if v_ad.archived_at is not null or v_ad.retirement_started_at is not null then raise exception 'advertisement_retirement_in_progress'; end if;
  if v_ad.status not in ('draft', 'expired', 'cancelled') then raise exception 'advertisement_not_payable'; end if;
  if exists (select 1 from public.advertisement_payments where advertisement_id = p_ad_id and status = 'pending') then raise exception 'advertisement_payment_pending'; end if;
  if v_ad.current_payment_id is null and exists (select 1 from public.advertisement_payments where advertisement_id = p_ad_id) then raise exception 'advertisement_payment_needs_review'; end if;
  insert into public.advertisement_payments(advertisement_id, user_id, amount, currency)
    values (p_ad_id, p_user_id, 5000, 'ARS') returning * into v_payment;
  update public.advertisements set current_payment_id = v_payment.id, status = 'awaiting_payment' where id = p_ad_id;
  return jsonb_build_object('payment_id', v_payment.id, 'brand_name', v_ad.brand_name);
end;
$$;

-- El servidor verifica al dueño antes de consultar o alterar un checkout externo.
create or replace function public.begin_advertisement_retirement(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad public.advertisements%rowtype; v_payment public.advertisement_payments%rowtype;
begin
  select * into v_ad from public.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  update public.advertisements set retirement_started_at = coalesce(retirement_started_at, now()) where id = v_ad.id;
  select * into v_payment from public.advertisement_payments
    where advertisement_id = v_ad.id and user_id = p_user_id and status = 'pending' for update;
  if found then
    return jsonb_build_object('payment_id', v_payment.id, 'preference_id', v_payment.preference_id, 'provider_payment_id', v_payment.payment_id);
  end if;
  return jsonb_build_object('payment_id', null);
end;
$$;

-- Solo cierra el comprobante aún pendiente y asociado a la preferencia verificada.
-- Los eventos posteriores de Mercado Pago siguen entrando por la RPC existente.
create or replace function public.finish_unpaid_advertisement_retirement(p_ad_id uuid, p_user_id uuid, p_payment_id uuid, p_preference_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad public.advertisements%rowtype; v_payment public.advertisement_payments%rowtype;
begin
  select * into v_ad from public.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found or v_ad.retirement_started_at is null then raise exception 'retirement_not_started'; end if;
  select * into v_payment from public.advertisement_payments where id = p_payment_id and advertisement_id = p_ad_id and user_id = p_user_id for update;
  if not found or v_payment.status <> 'pending' or v_payment.preference_id is distinct from p_preference_id or coalesce(p_preference_id, '') = '' or v_payment.payment_id is not null then raise exception 'payment_changed'; end if;
  if exists (select 1 from public.advertisement_payment_attempts where advertisement_payment_id = p_payment_id and status not in ('rejected', 'cancelled')) then raise exception 'payment_needs_review'; end if;
  update public.advertisement_payments set status = 'cancelled', payment_detail = 'checkout_closed_without_payment' where id = p_payment_id;
  update public.advertisements set archived_at = coalesce(archived_at, now()), status = 'cancelled' where id = p_ad_id;
  return jsonb_build_object('id', p_ad_id, 'closed', true);
end;
$$;
revoke all on function public.begin_advertisement_payment(uuid,uuid) from public, anon, authenticated;
revoke all on function public.begin_advertisement_retirement(uuid,uuid) from public, anon, authenticated;
revoke all on function public.finish_unpaid_advertisement_retirement(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.begin_advertisement_payment(uuid,uuid) to service_role;
grant execute on function public.begin_advertisement_retirement(uuid,uuid) to service_role;
grant execute on function public.finish_unpaid_advertisement_retirement(uuid,uuid,uuid,text) to service_role;
commit;
select pg_notify('pgrst', 'reload schema');
