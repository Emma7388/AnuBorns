-- Base de baja voluntaria EN PREPARACIÓN. No instalar hasta conectar y probar
-- activación, recuperación, catálogo, pagos y operaciones existentes.
-- No borra usuarios ni programa eliminaciones; las cuentas sin registro siguen activas.
begin;

-- Fallar antes de cambiar políticas si el esquema real no coincide con la auditoría.
do $$
declare item record;
begin
  if to_regclass('public.admin_user_controls') is null
     or not exists (select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='banned_until') then
    raise exception 'account_lifecycle_auth_precondition_failed';
  end if;
  for item in select * from (values
    ('public','profiles'),('public','products'),('public','orders'),
    ('public','order_items'),('public','carts'),('public','cart_items'),
    ('public','advertisements'),('public','advertisement_payments'),
    ('public','sale_dispatches'),('public','purchase_status_reads'),('storage','objects')
  ) as expected(schema_name,table_name) loop
    if not exists (
      select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname=item.schema_name and c.relname=item.table_name
        and c.relkind in ('r','p') and c.relrowsecurity
    ) then raise exception 'account_lifecycle_rls_precondition_failed'; end if;
  end loop;
end;
$$;

-- Solo el servidor puede consultar o modificar el estado voluntario completo.
create table public.account_lifecycle (
  user_id uuid primary key references auth.users(id) on delete restrict,
  status text not null check (status in ('active','inactive')),
  disabled_at timestamptz,
  recover_until timestamptz,
  updated_at timestamptz not null default now(),
  check ((status='active' and disabled_at is null and recover_until is null)
      or (status='inactive' and disabled_at is not null and recover_until > disabled_at))
);
alter table public.account_lifecycle enable row level security;
revoke all on public.account_lifecycle from public, anon, authenticated;
grant select, insert, update on public.account_lifecycle to service_role;

-- La política expone exclusivamente un booleano de la cuenta autenticada.
create function public.account_lifecycle_is_active()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and exists (select 1 from auth.users u where u.id=auth.uid() and (u.banned_until is null or u.banned_until <= now()))
    and not exists (select 1 from public.admin_user_controls c where c.user_id=auth.uid() and c.status='suspended')
    and not exists (select 1 from public.account_lifecycle where user_id=auth.uid() and status='inactive');
$$;
revoke all on function public.account_lifecycle_is_active() from public, anon;
grant execute on function public.account_lifecycle_is_active() to authenticated;

-- Solo service_role puede confirmar la recuperación de la cuenta autenticada.
-- El mismo bloqueo coordinado por administración protege frente a suspensiones.
create function public.reactivate_account_lifecycle(p_actor uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare state public.account_lifecycle%rowtype; banned timestamptz;
begin
  if p_actor is null then return 'unavailable'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('anuborns_admin_roles',0));
  select banned_until into banned from auth.users where id=p_actor for update;
  if not found then return 'unavailable'; end if;
  if (banned is not null and banned > now())
     or exists (select 1 from public.admin_user_controls where user_id=p_actor and status='suspended') then
    return 'blocked';
  end if;
  select * into state from public.account_lifecycle where user_id=p_actor for update;
  if not found then return 'unavailable'; end if;
  if state.status='active' then return 'active'; end if;
  if state.status <> 'inactive' or state.recover_until <= now() then return 'expired'; end if;
  update public.account_lifecycle set status='active',disabled_at=null,recover_until=null,updated_at=now() where user_id=p_actor;
  return 'reactivated';
end;
$$;
revoke all on function public.reactivate_account_lifecycle(uuid) from public, anon, authenticated;
grant execute on function public.reactivate_account_lifecycle(uuid) to service_role;

-- Una política restrictiva se combina con las reglas de propiedad existentes;
-- no crea por sí sola permisos de lectura o escritura adicionales.
do $$
declare item record;
begin
  for item in select * from (values
    ('public','profiles'),('public','products'),('public','orders'),
    ('public','order_items'),('public','carts'),('public','cart_items'),
    ('public','advertisements'),('public','advertisement_payments'),
    ('public','sale_dispatches'),('public','purchase_status_reads'),('storage','objects')
  ) as expected(schema_name,table_name) loop
    execute pg_catalog.format(
      'create policy account_lifecycle_active on %I.%I as restrictive for all to authenticated using ((select public.account_lifecycle_is_active())) with check ((select public.account_lifecycle_is_active()))',
      item.schema_name,item.table_name
    );
  end loop;
end;
$$;
-- No reemplazar un catálogo ausente sin revisar su instalación.
do $$ begin
  if not exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='catalog_products' and c.relkind='v') then
    raise exception 'account_lifecycle_catalog_precondition_failed';
  end if;
end $$;

-- El catálogo público no muestra publicaciones de cuentas inactivas.
create or replace view public.catalog_products
with (security_barrier = true, security_invoker = false) as
select
  p.id,
  p.user_id,
  p.title,
  p.description,
  p.price,
  p.currency,
  p.image_url,
  p.location,
  p.delivery_methods,
  p.seller_name,
  p.stock,
  p.publication_type,
  p.publication_status,
  p.publication_expires_at,
  p.created_at,
  c.slug as category_slug,
  c.name as category_name
from public.products as p
left join public.categories as c on c.id = p.category_id
where p.publication_status = 'active'
  and p.stock > 0
  and (p.publication_type = 'permanent' or p.publication_expires_at > now())
  and not exists (select 1 from public.account_lifecycle l where l.user_id=p.user_id and l.status='inactive');


commit;
