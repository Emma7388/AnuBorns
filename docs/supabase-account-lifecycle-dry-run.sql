-- Ensayo aislado: no consulta usuarios ni modifica datos reales; termina en ROLLBACK.
begin;
create schema ab_account_lifecycle_trial;
revoke all on schema ab_account_lifecycle_trial from public, anon, authenticated;
grant usage on schema ab_account_lifecycle_trial to authenticated, service_role;
create table ab_account_lifecycle_trial.users(id uuid primary key,banned_until timestamptz);
create table ab_account_lifecycle_trial.admin_user_controls(user_id uuid primary key,status text not null);
create function ab_account_lifecycle_trial.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant execute on function ab_account_lifecycle_trial.uid() to authenticated;
create table ab_account_lifecycle_trial.categories(id uuid primary key,slug text,name text);
create table ab_account_lifecycle_trial.products(
 owner_id uuid not null,id uuid,user_id uuid,title text,description text,price numeric,currency text,
 image_url text,location text,delivery_methods text[],seller_name text,stock integer,publication_type text,
 publication_status text,publication_expires_at timestamptz,created_at timestamptz,category_id uuid
);
do $$
declare table_name text;
begin
  foreach table_name in array array['profiles','orders','order_items','carts','cart_items','advertisements',
    'advertisement_payments','sale_dispatches','purchase_status_reads','storage_objects'] loop
    execute format('create table ab_account_lifecycle_trial.%I(owner_id uuid not null)',table_name);
  end loop;
  foreach table_name in array array['profiles','products','orders','order_items','carts','cart_items','advertisements',
    'advertisement_payments','sale_dispatches','purchase_status_reads','storage_objects'] loop
    execute format('alter table ab_account_lifecycle_trial.%I enable row level security',table_name);
    execute format('grant select,insert,update,delete on ab_account_lifecycle_trial.%I to authenticated',table_name);
    execute format('create policy owner_access on ab_account_lifecycle_trial.%I for all to authenticated using (owner_id=ab_account_lifecycle_trial.uid()) with check (owner_id=ab_account_lifecycle_trial.uid())',table_name);
  end loop;
end;
$$;

create or replace view ab_account_lifecycle_trial.catalog_products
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
from ab_account_lifecycle_trial.products as p
left join ab_account_lifecycle_trial.categories as c on c.id = p.category_id
where p.publication_status = 'active'
  and p.stock > 0
  and (p.publication_type = 'permanent' or p.publication_expires_at > now());



-- Fallar antes de cambiar políticas si el esquema real no coincide con la auditoría.
do $$
declare item record;
begin
  if to_regclass('ab_account_lifecycle_trial.admin_user_controls') is null
     or not exists (select 1 from information_schema.columns where table_schema='ab_account_lifecycle_trial' and table_name='users' and column_name='banned_until') then
    raise exception 'account_lifecycle_auth_precondition_failed';
  end if;
  for item in select * from (values
    ('ab_account_lifecycle_trial','profiles'),('ab_account_lifecycle_trial','products'),('ab_account_lifecycle_trial','orders'),
    ('ab_account_lifecycle_trial','order_items'),('ab_account_lifecycle_trial','carts'),('ab_account_lifecycle_trial','cart_items'),
    ('ab_account_lifecycle_trial','advertisements'),('ab_account_lifecycle_trial','advertisement_payments'),
    ('ab_account_lifecycle_trial','sale_dispatches'),('ab_account_lifecycle_trial','purchase_status_reads'),('ab_account_lifecycle_trial','storage_objects')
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
create table ab_account_lifecycle_trial.account_lifecycle (
  user_id uuid primary key references ab_account_lifecycle_trial.users(id) on delete restrict,
  status text not null check (status in ('active','inactive')),
  disabled_at timestamptz,
  recover_until timestamptz,
  updated_at timestamptz not null default now(),
  check ((status='active' and disabled_at is null and recover_until is null)
      or (status='inactive' and disabled_at is not null and recover_until > disabled_at))
);
alter table ab_account_lifecycle_trial.account_lifecycle enable row level security;
revoke all on ab_account_lifecycle_trial.account_lifecycle from public, anon, authenticated;
grant select, insert, update on ab_account_lifecycle_trial.account_lifecycle to service_role;

-- La política expone exclusivamente un booleano de la cuenta autenticada.
create function ab_account_lifecycle_trial.account_lifecycle_is_active()
returns boolean language sql stable security definer set search_path = '' as $$
  select ab_account_lifecycle_trial.uid() is not null
    and exists (select 1 from ab_account_lifecycle_trial.users u where u.id=ab_account_lifecycle_trial.uid() and (u.banned_until is null or u.banned_until <= now()))
    and not exists (select 1 from ab_account_lifecycle_trial.admin_user_controls c where c.user_id=ab_account_lifecycle_trial.uid() and c.status='suspended')
    and not exists (select 1 from ab_account_lifecycle_trial.account_lifecycle where user_id=ab_account_lifecycle_trial.uid() and status='inactive');
$$;
revoke all on function ab_account_lifecycle_trial.account_lifecycle_is_active() from public, anon;
grant execute on function ab_account_lifecycle_trial.account_lifecycle_is_active() to authenticated;

-- Solo service_role puede confirmar la recuperación de la cuenta autenticada.
-- El mismo bloqueo coordinado por administración protege frente a suspensiones.
create function ab_account_lifecycle_trial.reactivate_account_lifecycle(p_actor uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare state ab_account_lifecycle_trial.account_lifecycle%rowtype; banned timestamptz;
begin
  if p_actor is null then return 'unavailable'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ab_account_lifecycle_trial_roles',0));
  select banned_until into banned from ab_account_lifecycle_trial.users where id=p_actor for update;
  if not found then return 'unavailable'; end if;
  if (banned is not null and banned > now())
     or exists (select 1 from ab_account_lifecycle_trial.admin_user_controls where user_id=p_actor and status='suspended') then
    return 'blocked';
  end if;
  select * into state from ab_account_lifecycle_trial.account_lifecycle where user_id=p_actor for update;
  if not found then return 'unavailable'; end if;
  if state.status='active' then return 'active'; end if;
  if state.status <> 'inactive' or state.recover_until <= now() then return 'expired'; end if;
  update ab_account_lifecycle_trial.account_lifecycle set status='active',disabled_at=null,recover_until=null,updated_at=now() where user_id=p_actor;
  return 'reactivated';
end;
$$;
revoke all on function ab_account_lifecycle_trial.reactivate_account_lifecycle(uuid) from public, anon, authenticated;
grant execute on function ab_account_lifecycle_trial.reactivate_account_lifecycle(uuid) to service_role;

-- Una política restrictiva se combina con las reglas de propiedad existentes;
-- no crea por sí sola permisos de lectura o escritura adicionales.
do $$
declare item record;
begin
  for item in select * from (values
    ('ab_account_lifecycle_trial','profiles'),('ab_account_lifecycle_trial','products'),('ab_account_lifecycle_trial','orders'),
    ('ab_account_lifecycle_trial','order_items'),('ab_account_lifecycle_trial','carts'),('ab_account_lifecycle_trial','cart_items'),
    ('ab_account_lifecycle_trial','advertisements'),('ab_account_lifecycle_trial','advertisement_payments'),
    ('ab_account_lifecycle_trial','sale_dispatches'),('ab_account_lifecycle_trial','purchase_status_reads'),('ab_account_lifecycle_trial','storage_objects')
  ) as expected(schema_name,table_name) loop
    execute pg_catalog.format(
      'create policy account_lifecycle_active on %I.%I as restrictive for all to authenticated using ((select ab_account_lifecycle_trial.account_lifecycle_is_active())) with check ((select ab_account_lifecycle_trial.account_lifecycle_is_active()))',
      item.schema_name,item.table_name
    );
  end loop;
end;
$$;
-- No reemplazar un catálogo ausente sin revisar su instalación.
do $$ begin
  if not exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='ab_account_lifecycle_trial' and c.relname='catalog_products' and c.relkind='v') then
    raise exception 'account_lifecycle_catalog_precondition_failed';
  end if;
end $$;

-- El catálogo público no muestra publicaciones de cuentas inactivas.
create or replace view ab_account_lifecycle_trial.catalog_products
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
from ab_account_lifecycle_trial.products as p
left join ab_account_lifecycle_trial.categories as c on c.id = p.category_id
where p.publication_status = 'active'
  and p.stock > 0
  and (p.publication_type = 'permanent' or p.publication_expires_at > now())
  and not exists (select 1 from ab_account_lifecycle_trial.account_lifecycle l where l.user_id=p.user_id and l.status='inactive');



-- Solo identificadores fijos ficticios; no hay vínculos con auth.users real.
insert into ab_account_lifecycle_trial.users(id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
insert into ab_account_lifecycle_trial.account_lifecycle(user_id,status,disabled_at,recover_until)
 values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','inactive',now(),now()+interval '2 months');
insert into ab_account_lifecycle_trial.profiles(owner_id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
insert into ab_account_lifecycle_trial.products(owner_id,id,user_id,stock,publication_status,publication_type)
 values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',gen_random_uuid(),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,'active','permanent'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',gen_random_uuid(),'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,'active','permanent');
do $$
begin
 if has_function_privilege('anon','ab_account_lifecycle_trial.reactivate_account_lifecycle(uuid)','execute')
    or has_function_privilege('authenticated','ab_account_lifecycle_trial.reactivate_account_lifecycle(uuid)','execute')
    or not has_function_privilege('service_role','ab_account_lifecycle_trial.reactivate_account_lifecycle(uuid)','execute') then
   raise exception 'Permisos de recuperación incorrectos';
 end if;
 if (select count(*) from ab_account_lifecycle_trial.catalog_products)<>1 then raise exception 'Catálogo no oculta la cuenta inactiva'; end if;
end;
$$;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
set local role authenticated;
do $$
declare denied boolean := false;
begin
 if (select count(*) from ab_account_lifecycle_trial.profiles)<>0 then raise exception 'Cuenta inactiva puede leer'; end if;
 begin insert into ab_account_lifecycle_trial.profiles values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
 exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Cuenta inactiva puede escribir'; end if;
end;
$$;
reset role;
insert into ab_account_lifecycle_trial.admin_user_controls values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','suspended');
do $$ begin
 if ab_account_lifecycle_trial.reactivate_account_lifecycle('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')<>'blocked' then raise exception 'Se omitió suspensión'; end if;
end $$;
delete from ab_account_lifecycle_trial.admin_user_controls;
update ab_account_lifecycle_trial.account_lifecycle set disabled_at=now()-interval '3 months',recover_until=now()-interval '1 month';
do $$ begin
 if ab_account_lifecycle_trial.reactivate_account_lifecycle('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')<>'expired' then raise exception 'Se omitió vencimiento'; end if;
end $$;
update ab_account_lifecycle_trial.account_lifecycle set disabled_at=now(),recover_until=now()+interval '2 months';
do $$ begin
 if ab_account_lifecycle_trial.reactivate_account_lifecycle('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')<>'reactivated' then raise exception 'No se recuperó la cuenta'; end if;
 if ab_account_lifecycle_trial.reactivate_account_lifecycle('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')<>'active' then raise exception 'La recuperación no es idempotente'; end if;
 if (select count(*) from ab_account_lifecycle_trial.catalog_products)<>2 then raise exception 'Catálogo no restaurado'; end if;
end $$;
set local role authenticated;
do $$ begin
 if (select count(*) from ab_account_lifecycle_trial.profiles)<>1 then raise exception 'La cuenta recuperada no respeta propiedad'; end if;
end $$;
reset role;
select 'Ensayo de recuperación correcto; se ejecutará ROLLBACK' as resultado;
rollback;
