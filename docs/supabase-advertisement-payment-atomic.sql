-- Migración incremental: no ejecutar hasta revisar el código y el plan de despliegue.
-- Asocia cada publicidad a su comprobante actual y actualiza ambas filas en
-- una transacción. Los historiales ambiguos se dejan sin asociación automática.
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
commit;

-- Auditoría agregada: no expone identificadores ni datos personales.
select count(*) filter (where current_payment_id is null) as sin_comprobante_asociado,
  count(*) filter (where current_payment_id is not null) as con_comprobante_asociado
from public.advertisements;
