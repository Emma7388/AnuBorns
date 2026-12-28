-- Ensayo aislado: dos ordenes de revision y reembolso. Sin dinero real.
begin;
create schema ab_adv_refund_trial;
revoke all on schema ab_adv_refund_trial from public, anon, authenticated;
create table ab_adv_refund_trial.advertisements (
 id uuid primary key, user_id uuid not null, current_payment_id uuid,
 status text not null, image_url text, review_note text,
 reviewed_at timestamptz, reviewed_by uuid
);
create table ab_adv_refund_trial.advertisement_payments (
 id uuid primary key, advertisement_id uuid not null, user_id uuid not null,
 amount numeric not null, currency text not null, status text not null,
 payment_id text, payment_status text, payment_detail text, approved_at timestamptz
);
create table ab_adv_refund_trial.advertisement_payment_attempts (
 payment_id text primary key, advertisement_payment_id uuid not null,
 status text not null, status_detail text, updated_at timestamptz not null default now()
);
create or replace function ab_adv_refund_trial.apply_advertisement_payment(
  p_record_id uuid, p_payment_id text, p_status text, p_detail text,
  p_amount numeric, p_currency text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ad_id uuid;
  v_ad ab_adv_refund_trial.advertisements%rowtype;
  v_payment ab_adv_refund_trial.advertisement_payments%rowtype;
  v_status text;
  v_attempt ab_adv_refund_trial.advertisement_payment_attempts%rowtype;
begin
  select advertisement_id into v_ad_id from ab_adv_refund_trial.advertisement_payments where id = p_record_id;
  if not found then raise exception 'advertisement_payment_not_found'; end if;
  select * into v_ad from ab_adv_refund_trial.advertisements where id = v_ad_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  select * into v_payment from ab_adv_refund_trial.advertisement_payments where id = p_record_id for update;
  if not found or v_payment.user_id <> v_ad.user_id then raise exception 'advertisement_payment_invalid'; end if;
  if coalesce(p_payment_id, '') = '' or p_amount is null or p_amount <> v_payment.amount or p_currency is distinct from v_payment.currency then
    raise exception 'advertisement_payment_mismatch';
  end if;
  if v_ad.current_payment_id is null then raise exception 'advertisement_payment_needs_review'; end if;
  if coalesce(p_status, '') = '' then raise exception 'advertisement_payment_status_missing'; end if;
  -- Cada identificador remoto pertenece a un solo comprobante; no se reasigna.
  insert into ab_adv_refund_trial.advertisement_payment_attempts(payment_id, advertisement_payment_id, status, status_detail)
    values (p_payment_id, p_record_id, p_status, p_detail)
    on conflict (payment_id) do nothing;
  select * into v_attempt from ab_adv_refund_trial.advertisement_payment_attempts where payment_id = p_payment_id for update;
  if v_attempt.advertisement_payment_id <> p_record_id then raise exception 'advertisement_payment_id_conflict'; end if;
  -- Un evento viejo no puede deshacer una aprobación o devolución del intento.
  if (v_attempt.status in ('refunded', 'charged_back') and p_status not in ('refunded', 'charged_back'))
     or (v_attempt.status = 'approved' and p_status not in ('approved', 'refunded', 'charged_back')) then
    return jsonb_build_object('ok', true, 'advertisement_status', v_ad.status);
  end if;
  update ab_adv_refund_trial.advertisement_payment_attempts set status = p_status, status_detail = p_detail, updated_at = now()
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
  update ab_adv_refund_trial.advertisement_payments set status = v_status,
    payment_id = case when v_status in ('approved', 'refunded') then p_payment_id else null end,
    payment_status = p_status, payment_detail = p_detail,
    approved_at = case when v_status = 'approved' then coalesce(approved_at, now()) else approved_at end
    where id = p_record_id;
  if v_ad.current_payment_id = p_record_id then
    if v_status = 'approved' and v_ad.status in ('draft', 'awaiting_payment') then
      update ab_adv_refund_trial.advertisements set status = case when image_url is null then 'paid_pending_material' else 'pending_review' end,
        review_note = null, reviewed_at = null, reviewed_by = null where id = v_ad.id returning * into v_ad;
    elsif v_status = 'refunded' and v_ad.status <> 'cancelled' then
      update ab_adv_refund_trial.advertisements set status = 'cancelled' where id = v_ad.id returning * into v_ad;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'advertisement_status', v_ad.status);
end;
$$;

revoke all on function ab_adv_refund_trial.apply_advertisement_payment(uuid,text,text,text,numeric,text) from public, anon, authenticated;
insert into ab_adv_refund_trial.advertisements(id,user_id,current_payment_id,status,image_url) values
 ('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','pending_review','fixture'),
 ('10000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','pending_review','fixture');
insert into ab_adv_refund_trial.advertisement_payments(id,advertisement_id,user_id,amount,currency,status,payment_id,payment_status) values
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',5000,'ARS','approved','fixture-1','approved'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001',5000,'ARS','approved','fixture-2','approved');
insert into ab_adv_refund_trial.advertisement_payment_attempts(payment_id,advertisement_payment_id,status) values
 ('fixture-1','20000000-0000-4000-8000-000000000001','approved'),
 ('fixture-2','20000000-0000-4000-8000-000000000002','approved');
-- Reproduce las lecturas y el UPDATE condicional de la ruta administrativa.
create function public.ab_adv_trial_review(p_case integer, p_hold boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ad uuid; v_payment uuid; v_approved uuid; v_updated uuid;
 v_start timestamptz := pg_catalog.clock_timestamp();
begin
 if p_case not in (1,2) or p_hold is null then raise exception 'invalid_case'; end if;
 v_ad := case when p_case=1 then '10000000-0000-4000-8000-000000000001'::uuid else '10000000-0000-4000-8000-000000000002'::uuid end;
 select current_payment_id into v_payment from ab_adv_refund_trial.advertisements where id=v_ad and status='pending_review';
 select id into v_approved from ab_adv_refund_trial.advertisement_payments where id=v_payment and advertisement_id=v_ad and status='approved';
 if v_approved is not null then
  update ab_adv_refund_trial.advertisements set status='approved'
   where id=v_ad and status='pending_review' and current_payment_id=v_approved returning id into v_updated;
 end if;
 if p_hold and v_updated is not null then perform pg_catalog.pg_sleep(3); end if;
 return pg_catalog.jsonb_build_object('updated',v_updated is not null,'wait_seconds',pg_catalog.round(extract(epoch from pg_catalog.clock_timestamp()-v_start)::numeric,2));
end;
$$;
-- Aplica exactamente el cuerpo SQL propuesto, con IDs exclusivamente ficticios.
create function public.ab_adv_trial_refund(p_case integer, p_hold boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_payment uuid; v_result jsonb; v_start timestamptz := pg_catalog.clock_timestamp();
begin
 if p_case not in (1,2) or p_hold is null then raise exception 'invalid_case'; end if;
 v_payment := case when p_case=1 then '20000000-0000-4000-8000-000000000001'::uuid else '20000000-0000-4000-8000-000000000002'::uuid end;
 v_result := ab_adv_refund_trial.apply_advertisement_payment(v_payment,'fixture-' || p_case::text,'refunded',null,5000,'ARS');
 if p_hold then perform pg_catalog.pg_sleep(3); end if;
 return pg_catalog.jsonb_build_object('ok',v_result->'ok','wait_seconds',pg_catalog.round(extract(epoch from pg_catalog.clock_timestamp()-v_start)::numeric,2));
end;
$$;
revoke all on function public.ab_adv_trial_review(integer,boolean) from public, anon, authenticated;
revoke all on function public.ab_adv_trial_refund(integer,boolean) from public, anon, authenticated;
grant execute on function public.ab_adv_trial_review(integer,boolean) to service_role;
grant execute on function public.ab_adv_trial_refund(integer,boolean) to service_role;
commit;
select pg_notify('pgrst','reload schema');
select 'Ensayo aislado preparado' as resultado;
