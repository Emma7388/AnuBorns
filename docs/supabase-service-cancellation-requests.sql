-- Solicitudes separadas de baja de cuenta o publicidad. No ejecuta bajas ni pagos.
begin;
create table if not exists public.service_cancellation_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  kind text not null check (kind in ('account', 'advertising')),
  advertisement_id uuid references public.advertisements(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending', 'reviewed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  check ((kind = 'account' and advertisement_id is null) or (kind = 'advertising' and advertisement_id is not null))
);
create unique index if not exists service_cancellation_one_account_pending
  on public.service_cancellation_requests(user_id) where kind = 'account' and status = 'pending';
create unique index if not exists service_cancellation_one_ad_pending
  on public.service_cancellation_requests(user_id, advertisement_id) where kind = 'advertising' and status = 'pending';
alter table public.service_cancellation_requests enable row level security;
revoke all on public.service_cancellation_requests from public, anon, authenticated;
grant select, update on public.service_cancellation_requests to service_role;

-- La base verifica propiedad y evita solicitudes pendientes duplicadas.
create or replace function public.request_service_cancellation(p_actor uuid, p_kind text, p_advertisement uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_actor is null or p_kind is null or p_kind not in ('account','advertising')
     or (p_kind = 'account' and p_advertisement is not null)
     or (p_kind = 'advertising' and p_advertisement is null) then
    raise exception using errcode = '22023', message = 'invalid_cancellation_request';
  end if;
  if p_kind = 'advertising' then
    perform 1 from public.advertisements where id = p_advertisement and user_id = p_actor for share;
    if not found then raise exception using errcode = 'P0001', message = 'advertisement_not_available'; end if;
  end if;
  insert into public.service_cancellation_requests(user_id,kind,advertisement_id)
    values (p_actor,p_kind,p_advertisement) on conflict do nothing returning id into v_id;
  if v_id is null then
    select id into v_id from public.service_cancellation_requests
      where user_id = p_actor and kind = p_kind and advertisement_id is not distinct from p_advertisement and status = 'pending';
  end if;
  if v_id is null then raise exception using errcode = 'P0001', message = 'cancellation_retry_required'; end if;
  return v_id;
end;
$$;
revoke all on function public.request_service_cancellation(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.request_service_cancellation(uuid,text,uuid) to service_role;
commit;
select pg_notify('pgrst','reload schema');
