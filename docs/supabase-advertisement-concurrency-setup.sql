-- ENSAYO AISLADO: crea un esquema persistente sólo con datos ficticios.
-- No ejecuta pagos, no copia datos reales ni modifica las tablas public.
-- CREATE SCHEMA falla si el nombre ya existe; no sobrescribe ni elimina nada.
begin;
create schema ab_adv_concurrency_trial;
revoke all on schema ab_adv_concurrency_trial from public, anon, authenticated;
create table ab_adv_concurrency_trial.advertisements
  (like public.advertisements including defaults including constraints);
alter table ab_adv_concurrency_trial.advertisements add primary key (id);
alter table ab_adv_concurrency_trial.advertisements add column if not exists current_payment_id uuid;
create table ab_adv_concurrency_trial.advertisement_payments
  (like public.advertisement_payments including defaults including constraints);
alter table ab_adv_concurrency_trial.advertisement_payments add primary key (id);
create unique index ab_adv_concurrency_trial_one_pending
  on ab_adv_concurrency_trial.advertisement_payments(advertisement_id) where status = 'pending';
create table ab_adv_concurrency_trial.results (
  result text not null,
  wait_seconds numeric not null
);

-- La función de reserva reproduce el cuerpo de la migración en el esquema de prueba.
create or replace function ab_adv_concurrency_trial.begin_advertisement_payment(p_ad_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ad ab_adv_concurrency_trial.advertisements%rowtype;
  v_payment ab_adv_concurrency_trial.advertisement_payments%rowtype;
begin
  select * into v_ad from ab_adv_concurrency_trial.advertisements where id = p_ad_id and user_id = p_user_id for update;
  if not found then raise exception 'advertisement_not_found'; end if;
  if v_ad.status not in ('draft', 'expired', 'cancelled') then raise exception 'advertisement_not_payable'; end if;
  if exists (select 1 from ab_adv_concurrency_trial.advertisement_payments where advertisement_id = p_ad_id and status = 'pending') then
    raise exception 'advertisement_payment_pending';
  end if;
  -- No inferir si una publicidad con historial ambiguo ya fue pagada.
  if v_ad.current_payment_id is null and exists (select 1 from ab_adv_concurrency_trial.advertisement_payments where advertisement_id = p_ad_id) then
    raise exception 'advertisement_payment_needs_review';
  end if;
  insert into ab_adv_concurrency_trial.advertisement_payments(advertisement_id, user_id, amount, currency)
    values (p_ad_id, p_user_id, 5000, 'ARS') returning * into v_payment;
  update ab_adv_concurrency_trial.advertisements set current_payment_id = v_payment.id, status = 'awaiting_payment' where id = p_ad_id;
  return jsonb_build_object('payment_id', v_payment.id, 'brand_name', v_ad.brand_name);
end;
$$;

revoke all on function ab_adv_concurrency_trial.begin_advertisement_payment(uuid,uuid) from public, anon, authenticated;
insert into ab_adv_concurrency_trial.advertisements(id, user_id, brand_name)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Prueba aislada');
commit;

select 'Esquema de prueba creado; no se modificaron datos comerciales' as resultado;
