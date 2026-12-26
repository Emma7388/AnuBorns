-- Retiro lógico de publicidad: conserva comprobantes y no cancela pagos en MP.
-- Aplicar solo después de ensayar y coordinar el código compatible.
begin;
alter table public.advertisements add column if not exists archived_at timestamptz;

-- La misma fila serializa retiro y reserva para impedir nuevos ciclos tras el retiro.
create or replace function public.archive_advertisement(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad public.advertisements%rowtype;
begin
  select * into v_ad from public.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  if v_ad.archived_at is null then
    update public.advertisements set archived_at = now() where id = v_ad.id returning * into v_ad;
  end if;
  return jsonb_build_object('id',v_ad.id,'archived_at',v_ad.archived_at,'status',v_ad.status);
end;
$$;

-- Conserva la reserva atómica existente y agrega el control del retiro.
create or replace function public.begin_advertisement_payment(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad public.advertisements%rowtype; v_payment public.advertisement_payments%rowtype;
begin
  select * into v_ad from public.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  if v_ad.archived_at is not null then raise exception 'advertisement_archived'; end if;
  if v_ad.status not in ('draft', 'expired', 'cancelled') then raise exception 'advertisement_not_payable'; end if;
  if exists (select 1 from public.advertisement_payments where advertisement_id = p_ad_id and status = 'pending') then raise exception 'advertisement_payment_pending'; end if;
  if v_ad.current_payment_id is null and exists (select 1 from public.advertisement_payments where advertisement_id = p_ad_id) then raise exception 'advertisement_payment_needs_review'; end if;
  insert into public.advertisement_payments(advertisement_id, user_id, amount, currency)
    values (p_ad_id, p_user_id, 5000, 'ARS') returning * into v_payment;
  update public.advertisements set current_payment_id = v_payment.id, status = 'awaiting_payment' where id = p_ad_id;
  return jsonb_build_object('payment_id', v_payment.id, 'brand_name', v_ad.brand_name);
end;
$$;
revoke all on function public.archive_advertisement(uuid,uuid) from public, anon, authenticated;
grant execute on function public.archive_advertisement(uuid,uuid) to service_role;
revoke all on function public.begin_advertisement_payment(uuid,uuid) from public, anon, authenticated;
grant execute on function public.begin_advertisement_payment(uuid,uuid) to service_role;
commit;
select pg_notify('pgrst','reload schema');
