-- CANDIDATO: no instalar hasta integrar y ensayar el circuito de baja completo.
-- Un reclamo no se rechaza por una cuenta inactiva: pasa a revisión humana.
begin;
do $$
begin
  if to_regclass('public.account_lifecycle') is null or to_regclass('public.after_sales_cases') is null
     or to_regclass('public.after_sales_refund_intents') is null then
    raise exception 'account_after_sales_guard_precondition_failed';
  end if;
end;
$$;
create function public.guard_account_after_sales_creation()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.buyer_id is null or new.seller_id is null then raise exception 'account_not_available'; end if;
  -- Orden estable compartido con checkout evita inversiones entre cuentas.
  insert into public.account_lifecycle(user_id,status)
    select actor,'active' from (select new.buyer_id as actor union select new.seller_id) actors
    order by actor on conflict(user_id) do nothing;
  perform lifecycle.user_id from public.account_lifecycle lifecycle
    where lifecycle.user_id in(new.buyer_id,new.seller_id) order by lifecycle.user_id for update;
  if exists(select 1 from public.account_lifecycle lifecycle
    where lifecycle.user_id in(new.buyer_id,new.seller_id) and lifecycle.status <> 'active') then
    -- El administrador interviene; no se reanuda automáticamente un vendedor inactivo.
    new.status := 'needs_review';
    new.resume_status := null;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_account_after_sales_creation() from public,anon,authenticated;
create trigger account_guard_after_sales_creation before insert on public.after_sales_cases
  for each row execute function public.guard_account_after_sales_creation();

-- Impide iniciar un nuevo reembolso desde una cuenta ya desactivada.
-- No restringe actualizar intentos existentes ni recibir eventos externos.
create function public.guard_account_refund_creation()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
  if new.seller_id is null then raise exception 'account_not_available'; end if;
  insert into public.account_lifecycle(user_id,status) values(new.seller_id,'active')
    on conflict(user_id) do nothing;
  select status into v_status from public.account_lifecycle where user_id=new.seller_id for update;
  if v_status is distinct from 'active' then raise exception 'account_not_available'; end if;
  return new;
end;
$$;
revoke all on function public.guard_account_refund_creation() from public,anon,authenticated;
create trigger account_guard_refund_creation before insert on public.after_sales_refund_intents
  for each row execute function public.guard_account_refund_creation();
commit;
