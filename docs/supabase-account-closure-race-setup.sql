-- PRUEBA TEMPORAL: datos ficticios; no accede a usuarios, pagos ni compras reales.
-- Crear una sola vez. Eliminar con el script de limpieza al terminar.
begin;
create schema ab_account_closure_trial;
revoke all on schema ab_account_closure_trial from public,anon,authenticated;
create table ab_account_closure_trial.users(id uuid primary key);
create table ab_account_closure_trial.admin_users(user_id uuid);
create table ab_account_closure_trial.admin_user_controls(user_id uuid,status text);
create table ab_account_closure_trial.service_cancellation_requests(id uuid primary key,user_id uuid,kind text,status text,reviewed_by uuid);
create table ab_account_closure_trial.account_lifecycle(user_id uuid primary key,status text not null,disabled_at timestamptz,recover_until timestamptz,updated_at timestamptz default now());
create table ab_account_closure_trial.products(id uuid primary key,user_id uuid,stock int,publication_status text,publication_type text,publication_expires_at timestamptz,price numeric,currency text,title text,seller_name text,image_url text);
create table ab_account_closure_trial.orders(id uuid primary key default gen_random_uuid(),user_id uuid,status text,total_amount numeric,currency text,shipping_full_name text,shipping_address text,shipping_city text,shipping_phone text,shipping_requested boolean,shipping_cost numeric,shipping_status text,payment_status text,payment_detail text);
create table ab_account_closure_trial.order_items(order_id uuid,product_id text,product_uuid uuid,seller_user_id uuid,name text,qty int,unit_price numeric,unit text,provider text,image text);
-- Diagnóstico mínimo para el ensayo: detecta la compra ficticia confirmada.
create function ab_account_closure_trial.account_closure_readiness(p_actor uuid) returns jsonb language sql as $$
 select jsonb_build_object('compras_pendientes',(select count(*) from ab_account_closure_trial.orders where user_id=p_actor),'ventas_pendientes',(select count(*) from ab_account_closure_trial.order_items where seller_user_id=p_actor),'ventas_sin_vendedor_identificado',0,'reclamos_abiertos',0,'stock_por_decidir',0,'pagos_publicidad_pendientes',0,'pagos_publicacion_pendientes',0,'publicidades_vigentes_o_en_revision',0,'administrador_en_base',false);
$$;
create or replace function ab_account_closure_trial.create_checkout_order_atomic(
  p_user_id uuid, p_status text, p_total_amount numeric, p_currency text,
  p_shipping_full_name text, p_shipping_address text, p_shipping_city text,
  p_shipping_phone text, p_shipping_requested boolean, p_shipping_cost numeric,
  p_shipping_status text, p_payment_status text, p_payment_detail text, p_items jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  requested_count integer;
  distinct_count integer;
  mismatch_count integer;
  product_total numeric;
  product_currency text;
  product_currencies integer;
  created_order ab_account_closure_trial.orders%rowtype;
  unavailable_ids text[];
begin
  if p_user_id is null or p_status is null or p_status <> all(array['pending','approved']::text[])
     or p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50
     or p_total_amount is null or p_total_amount < 0
     or p_shipping_cost is null or p_shipping_cost < 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;

  begin
    select count(*), count(distinct product_id)
    into requested_count, distinct_count
    from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer);
  exception when others then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end;
  if requested_count <> distinct_count then
    return jsonb_build_object('ok', false, 'code', 'duplicate_products');
  end if;

  -- Bloqueo estable de todas las filas evita sobreventa en checkouts simultaneos.
  perform products.id
  from ab_account_closure_trial.products as products
  join jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
    on requested.product_id = products.id
  order by products.id
  for update of products;

  select array_agg(requested.product_id::text order by requested.product_id)
  into unavailable_ids
  from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
  left join ab_account_closure_trial.products as products on products.id = requested.product_id
  where products.id is null or requested.qty < 1 or requested.qty > 100
     or products.stock < requested.qty
     or products.publication_status <> 'active'
     or (products.publication_type = 'monthly'
         and (products.publication_expires_at is null or products.publication_expires_at <= now()));
  if coalesce(array_length(unavailable_ids, 1), 0) > 0 then
    return jsonb_build_object(
      'ok', false,
      'code', 'product_unavailable',
      'sold_product_ids', to_jsonb(unavailable_ids)
    );
  end if;

  select count(*) into mismatch_count
  from jsonb_to_recordset(p_items) as requested(
    product_id uuid, qty integer, unit_price numeric, currency text, provider_user_id uuid
  )
  join ab_account_closure_trial.products as products on products.id = requested.product_id
  where products.price is distinct from requested.unit_price
     or upper(products.currency) is distinct from upper(requested.currency)
     or products.user_id is distinct from requested.provider_user_id
     or products.user_id = p_user_id;
  if mismatch_count > 0 then
    return jsonb_build_object('ok', false, 'code', 'products_changed');
  end if;

  select
    sum(products.price * requested.qty),
    count(distinct upper(products.currency)),
    min(upper(products.currency))
  into product_total, product_currencies, product_currency
  from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
  join ab_account_closure_trial.products as products on products.id = requested.product_id;
  if product_currencies <> 1 or product_currency is distinct from upper(p_currency)
     or product_total + p_shipping_cost is distinct from p_total_amount then
    return jsonb_build_object('ok', false, 'code', 'products_changed');
  end if;

  insert into ab_account_closure_trial.orders (
    user_id,status,total_amount,currency,shipping_full_name,shipping_address,
    shipping_city,shipping_phone,shipping_requested,shipping_cost,shipping_status,
    payment_status,payment_detail
  ) values (
    p_user_id,p_status,p_total_amount,upper(p_currency),nullif(btrim(p_shipping_full_name),''),
    nullif(btrim(p_shipping_address),''),nullif(btrim(p_shipping_city),''),
    nullif(btrim(p_shipping_phone),''),p_shipping_requested,p_shipping_cost,p_shipping_status,
    nullif(btrim(p_payment_status),''),nullif(btrim(p_payment_detail),'')
  ) returning * into created_order;

  insert into ab_account_closure_trial.order_items (
    order_id,product_id,product_uuid,seller_user_id,name,qty,unit_price,unit,provider,image
  )
  select
    created_order.id,
    products.id::text,
    products.id,
    products.user_id,
    products.title,
    requested.qty,
    products.price,
    null,
    nullif(btrim(products.seller_name),''),
    nullif(btrim(products.image_url),'')
  from rows from (
    jsonb_to_recordset(p_items) as (
      product_id uuid, qty integer, unit_price numeric, currency text, provider_user_id uuid
    )
  ) with ordinality as requested(
    product_id, qty, unit_price, currency, provider_user_id, position
  )
  join ab_account_closure_trial.products as products on products.id = requested.product_id
  order by requested.position;

  return jsonb_build_object('ok', true, 'order', to_jsonb(created_order));
end;
$$;
-- EN PREPARACIÓN: no instalar hasta integrar la baja y probar concurrencia real.
-- Comprueba que la función instalada sea exactamente la versión base del proyecto.
do $verify$
begin
  if to_regclass('ab_account_closure_trial.account_lifecycle') is null or not exists (
    select 1 from pg_catalog.pg_proc
    where oid=to_regprocedure('ab_account_closure_trial.create_checkout_order_atomic(uuid,text,numeric,text,text,text,text,text,boolean,numeric,text,text,text,jsonb)')
      and regexp_replace(prosrc,'^\s+|\s+$','','g')=regexp_replace($baseline$declare
  requested_count integer;
  distinct_count integer;
  mismatch_count integer;
  product_total numeric;
  product_currency text;
  product_currencies integer;
  created_order ab_account_closure_trial.orders%rowtype;
  unavailable_ids text[];
begin
  if p_user_id is null or p_status is null or p_status <> all(array['pending','approved']::text[])
     or p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50
     or p_total_amount is null or p_total_amount < 0
     or p_shipping_cost is null or p_shipping_cost < 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;

  begin
    select count(*), count(distinct product_id)
    into requested_count, distinct_count
    from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer);
  exception when others then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end;
  if requested_count <> distinct_count then
    return jsonb_build_object('ok', false, 'code', 'duplicate_products');
  end if;

  -- Bloqueo estable de todas las filas evita sobreventa en checkouts simultaneos.
  perform products.id
  from ab_account_closure_trial.products as products
  join jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
    on requested.product_id = products.id
  order by products.id
  for update of products;

  select array_agg(requested.product_id::text order by requested.product_id)
  into unavailable_ids
  from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
  left join ab_account_closure_trial.products as products on products.id = requested.product_id
  where products.id is null or requested.qty < 1 or requested.qty > 100
     or products.stock < requested.qty
     or products.publication_status <> 'active'
     or (products.publication_type = 'monthly'
         and (products.publication_expires_at is null or products.publication_expires_at <= now()));
  if coalesce(array_length(unavailable_ids, 1), 0) > 0 then
    return jsonb_build_object(
      'ok', false,
      'code', 'product_unavailable',
      'sold_product_ids', to_jsonb(unavailable_ids)
    );
  end if;

  select count(*) into mismatch_count
  from jsonb_to_recordset(p_items) as requested(
    product_id uuid, qty integer, unit_price numeric, currency text, provider_user_id uuid
  )
  join ab_account_closure_trial.products as products on products.id = requested.product_id
  where products.price is distinct from requested.unit_price
     or upper(products.currency) is distinct from upper(requested.currency)
     or products.user_id is distinct from requested.provider_user_id
     or products.user_id = p_user_id;
  if mismatch_count > 0 then
    return jsonb_build_object('ok', false, 'code', 'products_changed');
  end if;

  select
    sum(products.price * requested.qty),
    count(distinct upper(products.currency)),
    min(upper(products.currency))
  into product_total, product_currencies, product_currency
  from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
  join ab_account_closure_trial.products as products on products.id = requested.product_id;
  if product_currencies <> 1 or product_currency is distinct from upper(p_currency)
     or product_total + p_shipping_cost is distinct from p_total_amount then
    return jsonb_build_object('ok', false, 'code', 'products_changed');
  end if;

  insert into ab_account_closure_trial.orders (
    user_id,status,total_amount,currency,shipping_full_name,shipping_address,
    shipping_city,shipping_phone,shipping_requested,shipping_cost,shipping_status,
    payment_status,payment_detail
  ) values (
    p_user_id,p_status,p_total_amount,upper(p_currency),nullif(btrim(p_shipping_full_name),''),
    nullif(btrim(p_shipping_address),''),nullif(btrim(p_shipping_city),''),
    nullif(btrim(p_shipping_phone),''),p_shipping_requested,p_shipping_cost,p_shipping_status,
    nullif(btrim(p_payment_status),''),nullif(btrim(p_payment_detail),'')
  ) returning * into created_order;

  insert into ab_account_closure_trial.order_items (
    order_id,product_id,product_uuid,seller_user_id,name,qty,unit_price,unit,provider,image
  )
  select
    created_order.id,
    products.id::text,
    products.id,
    products.user_id,
    products.title,
    requested.qty,
    products.price,
    null,
    nullif(btrim(products.seller_name),''),
    nullif(btrim(products.image_url),'')
  from rows from (
    jsonb_to_recordset(p_items) as (
      product_id uuid, qty integer, unit_price numeric, currency text, provider_user_id uuid
    )
  ) with ordinality as requested(
    product_id, qty, unit_price, currency, provider_user_id, position
  )
  join ab_account_closure_trial.products as products on products.id = requested.product_id
  order by requested.position;

  return jsonb_build_object('ok', true, 'order', to_jsonb(created_order));
end;$baseline$,'^\s+|\s+$','','g')
  ) then raise exception 'account_checkout_precondition_failed'; end if;
end;
$verify$;

create or replace function ab_account_closure_trial.create_checkout_order_atomic(
  p_user_id uuid, p_status text, p_total_amount numeric, p_currency text,
  p_shipping_full_name text, p_shipping_address text, p_shipping_city text,
  p_shipping_phone text, p_shipping_requested boolean, p_shipping_cost numeric,
  p_shipping_status text, p_payment_status text, p_payment_detail text, p_items jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  requested_count integer;
  distinct_count integer;
  mismatch_count integer;
  product_total numeric;
  product_currency text;
  product_currencies integer;
  created_order ab_account_closure_trial.orders%rowtype;
  unavailable_ids text[];
begin
  if p_user_id is null or p_status is null or p_status <> all(array['pending','approved']::text[])
     or p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50
     or p_total_amount is null or p_total_amount < 0
     or p_shipping_cost is null or p_shipping_cost < 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;

  begin
    select count(*), count(distinct product_id)
    into requested_count, distinct_count
    from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer);
  exception when others then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end;
  if requested_count <> distinct_count then
    return jsonb_build_object('ok', false, 'code', 'duplicate_products');
  end if;

  -- El comprador y los vendedores toman sus filas en el mismo orden que la baja.
  -- Las cuentas sin registro reciben una fila activa sin cambiar cuentas existentes.
  insert into ab_account_closure_trial.account_lifecycle(user_id,status)
    select owners.user_id,'active' from (
      select p_user_id as user_id
      union
      select products.user_id from ab_account_closure_trial.products products
      join jsonb_to_recordset(p_items) as requested(product_id uuid,qty integer)
        on requested.product_id=products.id
      where products.user_id is not null
    ) owners order by owners.user_id on conflict (user_id) do nothing;

  perform lifecycle.user_id from ab_account_closure_trial.account_lifecycle lifecycle
    where lifecycle.user_id in (
      select p_user_id
      union
      select products.user_id from ab_account_closure_trial.products products
      join jsonb_to_recordset(p_items) as requested(product_id uuid,qty integer)
        on requested.product_id=products.id
      where products.user_id is not null
    ) order by lifecycle.user_id for update;

  if exists (select 1 from ab_account_closure_trial.account_lifecycle lifecycle
    where lifecycle.status <> 'active' and lifecycle.user_id in (
      select p_user_id
      union
      select products.user_id from ab_account_closure_trial.products products
      join jsonb_to_recordset(p_items) as requested(product_id uuid,qty integer)
        on requested.product_id=products.id
      where products.user_id is not null
    )) then
    return jsonb_build_object('ok',false,'code','account_unavailable');
  end if;

  -- Bloqueo estable de todas las filas evita sobreventa en checkouts simultaneos.
  perform products.id
  from ab_account_closure_trial.products as products
  join jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
    on requested.product_id = products.id
  order by products.id
  for update of products;

  select array_agg(requested.product_id::text order by requested.product_id)
  into unavailable_ids
  from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
  left join ab_account_closure_trial.products as products on products.id = requested.product_id
  where products.id is null or requested.qty < 1 or requested.qty > 100
     or products.stock < requested.qty
     or products.publication_status <> 'active'
     or (products.publication_type = 'monthly'
         and (products.publication_expires_at is null or products.publication_expires_at <= now()));
  if coalesce(array_length(unavailable_ids, 1), 0) > 0 then
    return jsonb_build_object(
      'ok', false,
      'code', 'product_unavailable',
      'sold_product_ids', to_jsonb(unavailable_ids)
    );
  end if;

  select count(*) into mismatch_count
  from jsonb_to_recordset(p_items) as requested(
    product_id uuid, qty integer, unit_price numeric, currency text, provider_user_id uuid
  )
  join ab_account_closure_trial.products as products on products.id = requested.product_id
  where products.price is distinct from requested.unit_price
     or upper(products.currency) is distinct from upper(requested.currency)
     or products.user_id is distinct from requested.provider_user_id
     or products.user_id = p_user_id;
  if mismatch_count > 0 then
    return jsonb_build_object('ok', false, 'code', 'products_changed');
  end if;

  select
    sum(products.price * requested.qty),
    count(distinct upper(products.currency)),
    min(upper(products.currency))
  into product_total, product_currencies, product_currency
  from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
  join ab_account_closure_trial.products as products on products.id = requested.product_id;
  if product_currencies <> 1 or product_currency is distinct from upper(p_currency)
     or product_total + p_shipping_cost is distinct from p_total_amount then
    return jsonb_build_object('ok', false, 'code', 'products_changed');
  end if;

  insert into ab_account_closure_trial.orders (
    user_id,status,total_amount,currency,shipping_full_name,shipping_address,
    shipping_city,shipping_phone,shipping_requested,shipping_cost,shipping_status,
    payment_status,payment_detail
  ) values (
    p_user_id,p_status,p_total_amount,upper(p_currency),nullif(btrim(p_shipping_full_name),''),
    nullif(btrim(p_shipping_address),''),nullif(btrim(p_shipping_city),''),
    nullif(btrim(p_shipping_phone),''),p_shipping_requested,p_shipping_cost,p_shipping_status,
    nullif(btrim(p_payment_status),''),nullif(btrim(p_payment_detail),'')
  ) returning * into created_order;

  insert into ab_account_closure_trial.order_items (
    order_id,product_id,product_uuid,seller_user_id,name,qty,unit_price,unit,provider,image
  )
  select
    created_order.id,
    products.id::text,
    products.id,
    products.user_id,
    products.title,
    requested.qty,
    products.price,
    null,
    nullif(btrim(products.seller_name),''),
    nullif(btrim(products.image_url),'')
  from rows from (
    jsonb_to_recordset(p_items) as (
      product_id uuid, qty integer, unit_price numeric, currency text, provider_user_id uuid
    )
  ) with ordinality as requested(
    product_id, qty, unit_price, currency, provider_user_id, position
  )
  join ab_account_closure_trial.products as products on products.id = requested.product_id
  order by requested.position;

  return jsonb_build_object('ok', true, 'order', to_jsonb(created_order));
end;
$$;

revoke all on function ab_account_closure_trial.create_checkout_order_atomic(uuid,text,numeric,text,text,text,text,text,boolean,numeric,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function ab_account_closure_trial.create_checkout_order_atomic(uuid,text,numeric,text,text,text,text,text,boolean,numeric,text,text,text,jsonb) to service_role;
-- CANDIDATO DE PRUEBA. No instalar: faltan coordinación de publicidad,
-- posventa, eventos externos y ensayos con transacciones simultáneas.
-- No borra datos ni programa una eliminación posterior.
alter table ab_account_closure_trial.service_cancellation_requests add column completed_at timestamptz;

-- La API debe verificar la identidad del administrador y los administradores
-- configurados externamente; esta función solo es ejecutable por el servidor.
create function ab_account_closure_trial.deactivate_account_lifecycle(p_request uuid,p_admin uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_request ab_account_closure_trial.service_cancellation_requests%rowtype;
  v_lifecycle ab_account_closure_trial.account_lifecycle%rowtype;
  v_readiness jsonb;
  v_key text;
  v_now timestamptz;
begin
  if p_request is null or p_admin is null then return 'unavailable'; end if;
  -- Coordinar con suspensiones y cambios del rol administrativo.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ab_account_trial_roles',0));
  select * into v_request from ab_account_closure_trial.service_cancellation_requests where id=p_request for update;
  if not found or v_request.kind <> 'account' or v_request.user_id=p_admin then return 'unavailable'; end if;
  if v_request.completed_at is not null then return 'already_completed'; end if;
  if v_request.status <> 'reviewed' then return 'needs_review'; end if;
  perform 1 from ab_account_closure_trial.users where id=v_request.user_id for update;
  if not found then return 'unavailable'; end if;
  if exists(select 1 from ab_account_closure_trial.admin_users where user_id=v_request.user_id)
     or exists(select 1 from ab_account_closure_trial.admin_user_controls where user_id=v_request.user_id and status='suspended') then
    return 'needs_review';
  end if;
  -- Mismo registro que bloquea la reserva de compra antes de crear una orden.
  insert into ab_account_closure_trial.account_lifecycle(user_id,status) values(v_request.user_id,'active')
    on conflict(user_id) do nothing;
  select * into v_lifecycle from ab_account_closure_trial.account_lifecycle where user_id=v_request.user_id for update;
  if v_lifecycle.status <> 'active' then return 'needs_review'; end if;
  v_readiness := ab_account_closure_trial.account_closure_readiness(v_request.user_id);
  foreach v_key in array array['compras_pendientes','ventas_pendientes',
    'ventas_sin_vendedor_identificado','reclamos_abiertos','stock_por_decidir',
    'pagos_publicidad_pendientes','pagos_publicacion_pendientes',
    'publicidades_vigentes_o_en_revision'] loop
    -- Si falta un dato o su formato no es válido, no se confirma la baja.
    if pg_catalog.jsonb_typeof(v_readiness->v_key) is distinct from 'number'
       or (v_readiness->>v_key)::numeric <> 0 then return 'needs_review'; end if;
  end loop;
  if v_readiness->'administrador_en_base' is distinct from 'false'::jsonb then return 'needs_review'; end if;
  v_now := pg_catalog.clock_timestamp();
  update ab_account_closure_trial.account_lifecycle set status='inactive',disabled_at=v_now,
    recover_until=v_now+interval '2 months',updated_at=v_now where user_id=v_request.user_id;
  update ab_account_closure_trial.service_cancellation_requests set completed_at=v_now,reviewed_by=p_admin where id=p_request;
  return 'deactivated';
end;
$$;
revoke all on function ab_account_closure_trial.deactivate_account_lifecycle(uuid,uuid) from public,anon,authenticated;
grant execute on function ab_account_closure_trial.deactivate_account_lifecycle(uuid,uuid) to service_role;

-- Cada par usa vendedor, comprador, producto y solicitud diferentes.
insert into ab_account_closure_trial.users values
 ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002'),
 ('10000000-0000-4000-8000-000000000003'),('10000000-0000-4000-8000-000000000004'),('10000000-0000-4000-8000-000000000005');
insert into ab_account_closure_trial.products(id,user_id,stock,publication_status,publication_type,price,currency,title) values
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',1,'active','permanent',10,'ARS','Ficticio 1'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003',1,'active','permanent',10,'ARS','Ficticio 2');
insert into ab_account_closure_trial.service_cancellation_requests values
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','account','reviewed',null,null),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','account','reviewed',null,null);
insert into ab_account_closure_trial.account_lifecycle(user_id,status) select id,'active' from ab_account_closure_trial.users;

-- Se toma el mismo bloqueo y se llama al código candidato de checkout.
create function public.ab_account_trial_checkout_first() returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform 1 from ab_account_closure_trial.account_lifecycle where user_id='10000000-0000-4000-8000-000000000001' for update;
 perform pg_catalog.pg_sleep(4);
 return ab_account_closure_trial.create_checkout_order_atomic('10000000-0000-4000-8000-000000000002','pending',10,'ARS','','','','',false,0,'pending','pending','', '[{"product_id":"20000000-0000-4000-8000-000000000001","qty":1,"unit_price":10,"currency":"ARS","provider_user_id":"10000000-0000-4000-8000-000000000001"}]'::jsonb);
end; $$;
create function public.ab_account_trial_close_second() returns jsonb language plpgsql security definer set search_path='' as $$
declare v_start timestamptz:=pg_catalog.clock_timestamp();v_result text;
begin
 v_result:=ab_account_closure_trial.deactivate_account_lifecycle('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000005');
 return pg_catalog.jsonb_build_object('result',v_result,'wait_seconds',pg_catalog.round(extract(epoch from pg_catalog.clock_timestamp()-v_start)::numeric,2));
end; $$;

-- Ensayo inverso: se inicia la baja antes de la compra.
create function public.ab_account_trial_close_first() returns text language plpgsql security definer set search_path='' as $$
begin
 perform 1 from ab_account_closure_trial.account_lifecycle where user_id='10000000-0000-4000-8000-000000000003' for update;
 perform pg_catalog.pg_sleep(4);
 return ab_account_closure_trial.deactivate_account_lifecycle('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000005');
end; $$;
create function public.ab_account_trial_checkout_second() returns jsonb language plpgsql security definer set search_path='' as $$
declare v_start timestamptz:=pg_catalog.clock_timestamp();v_result jsonb;
begin
 v_result:=ab_account_closure_trial.create_checkout_order_atomic('10000000-0000-4000-8000-000000000004','pending',10,'ARS','','','','',false,0,'pending','pending','', '[{"product_id":"20000000-0000-4000-8000-000000000002","qty":1,"unit_price":10,"currency":"ARS","provider_user_id":"10000000-0000-4000-8000-000000000003"}]'::jsonb);
 return pg_catalog.jsonb_build_object('result',v_result->>'code','wait_seconds',pg_catalog.round(extract(epoch from pg_catalog.clock_timestamp()-v_start)::numeric,2));
end; $$;
revoke all on function public.ab_account_trial_checkout_first(),public.ab_account_trial_close_second(),public.ab_account_trial_close_first(),public.ab_account_trial_checkout_second() from public,anon,authenticated;
grant execute on function public.ab_account_trial_checkout_first(),public.ab_account_trial_close_second(),public.ab_account_trial_close_first(),public.ab_account_trial_checkout_second() to service_role;
commit;
select pg_notify('pgrst','reload schema');
select 'Ensayo de baja y compra preparado' as resultado;
