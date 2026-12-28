-- CANDIDATO EN PREPARACIÓN: no instalar hasta completar y ensayar la baja.
-- Coordina únicamente la creación de comprobantes nuevos; permite actualizar
-- los existentes para no impedir la conciliación de pagos y reembolsos externos.
begin;
do $$
begin
  if to_regclass('public.account_lifecycle') is null
     or to_regclass('public.advertisement_payments') is null
     or to_regclass('public.product_publication_payments') is null then
    raise exception 'account_payment_guard_precondition_failed';
  end if;
end;
$$;

-- La fila de cuenta se toma bajo el mismo bloqueo empleado por la baja.
create function public.guard_account_payment_creation()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
  if new.user_id is null then raise exception 'account_not_available'; end if;
  insert into public.account_lifecycle(user_id,status) values(new.user_id,'active')
    on conflict(user_id) do nothing;
  select status into v_status from public.account_lifecycle where user_id=new.user_id for update;
  if v_status is distinct from 'active' then raise exception 'account_not_available'; end if;
  return new;
end;
$$;
revoke all on function public.guard_account_payment_creation() from public,anon,authenticated;
create trigger account_guard_advertisement_payment before insert on public.advertisement_payments
  for each row execute function public.guard_account_payment_creation();
create trigger account_guard_publication_payment before insert on public.product_publication_payments
  for each row execute function public.guard_account_payment_creation();
commit;
