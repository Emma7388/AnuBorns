-- AUDITORÍA DE SOLO LECTURA. No instala funciones, no muestra datos de usuarios.
with base as (
-- Solo lectura: comprobar dependencias antes del despliegue completo.
with required_columns(tabla,columna) as (values
 ('orders','id'),('orders','user_id'),('orders','status'),('orders','payment_id'),('orders','total_amount'),('orders','currency'),
 ('order_items','id'),('order_items','order_id'),('order_items','product_id'),('order_items','seller_user_id'),('order_items','qty'),
 ('products','id'),('products','user_id'),('products','stock'),('products','publication_status'),('products','publication_type'),('products','publication_expires_at'),
 ('product_checkout_reservations','product_id'),('product_checkout_reservations','order_id'),('product_checkout_reservations','qty'),
 ('sale_dispatches','order_id'),('sale_dispatches','seller_id')
)
select
  to_regclass('public.orders') is not null as ordenes_existen,
  to_regclass('public.order_items') is not null as items_existen,
  to_regclass('public.products') is not null as productos_existen,
  to_regclass('public.product_checkout_reservations') is not null as reservas_existen,
  to_regclass('public.sale_dispatches') is not null as despachos_existen,
  (select count(*) from required_columns r where not exists(select 1 from information_schema.columns c where c.table_schema='public' and c.table_name=r.tabla and c.column_name=r.columna)) as columnas_faltantes,
  (select data_type from information_schema.columns where table_schema='public' and table_name='order_items' and column_name='id') as tipo_id_item,
  coalesce((select md5(regexp_replace(prosrc,'[[:space:]]+','','g'))='4843f6ba4a426c1481380d0e97a36ee7' from pg_proc where oid=to_regprocedure('public.sync_order_stock_reservations()')),false) as funcion_stock_coincide_con_proyecto,
  exists(select 1 from pg_trigger t where t.tgrelid=to_regclass('public.orders') and t.tgname='orders_sync_product_reservations' and not t.tgisinternal and t.tgenabled in ('O','A') and t.tgfoid=to_regprocedure('public.sync_order_stock_reservations()')) as trigger_stock_correcto,
  to_regclass('public.after_sales_cases') is not null as posventa_ya_instalada,
  to_regclass('public.public_withdrawal_requests') is not null as arrepentimiento_ya_instalado,
  to_regclass('public.service_cancellation_requests') is not null as bajas_ya_instaladas
), tablas(esquema,nombre) as (
 values ('public','profiles'),('public','products'),('public','orders'),('public','order_items'),('public','carts'),('public','cart_items'),('public','advertisements'),('public','advertisement_payments'),('public','sale_dispatches'),('public','purchase_status_reads'),('storage','objects')
)
select
 (select row_to_json(base) from base) as posventa_y_compras,
 coalesce((select regexp_replace(prosrc,'^\s+|\s+$','','g')=regexp_replace($baseline$declare
  requested_count integer;
  distinct_count integer;
  mismatch_count integer;
  product_total numeric;
  product_currency text;
  product_currencies integer;
  created_order public.orders%rowtype;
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
  from public.products as products
  join jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
    on requested.product_id = products.id
  order by products.id
  for update of products;

  select array_agg(requested.product_id::text order by requested.product_id)
  into unavailable_ids
  from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
  left join public.products as products on products.id = requested.product_id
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
  join public.products as products on products.id = requested.product_id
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
  join public.products as products on products.id = requested.product_id;
  if product_currencies <> 1 or product_currency is distinct from upper(p_currency)
     or product_total + p_shipping_cost is distinct from p_total_amount then
    return jsonb_build_object('ok', false, 'code', 'products_changed');
  end if;

  insert into public.orders (
    user_id,status,total_amount,currency,shipping_full_name,shipping_address,
    shipping_city,shipping_phone,shipping_requested,shipping_cost,shipping_status,
    payment_status,payment_detail
  ) values (
    p_user_id,p_status,p_total_amount,upper(p_currency),nullif(btrim(p_shipping_full_name),''),
    nullif(btrim(p_shipping_address),''),nullif(btrim(p_shipping_city),''),
    nullif(btrim(p_shipping_phone),''),p_shipping_requested,p_shipping_cost,p_shipping_status,
    nullif(btrim(p_payment_status),''),nullif(btrim(p_payment_detail),'')
  ) returning * into created_order;

  insert into public.order_items (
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
  join public.products as products on products.id = requested.product_id
  order by requested.position;

  return jsonb_build_object('ok', true, 'order', to_jsonb(created_order));
end;$baseline$,'^\s+|\s+$','','g') from pg_catalog.pg_proc where oid=to_regprocedure('public.create_checkout_order_atomic(uuid,text,numeric,text,text,text,text,text,boolean,numeric,text,text,text,jsonb)')),false) as checkout_coincide_con_proyecto,
 to_regclass('public.catalog_products') is not null as catalogo_existe,
 (select count(*) from tablas t where not exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname=t.esquema and c.relname=t.nombre and c.relrowsecurity)) as tablas_sin_rls_o_ausentes,
 to_regclass('public.admin_user_controls') is not null as control_administrativo_existe,
 to_regclass('public.product_publication_payments') is not null as pagos_publicacion_existen,
 exists(select 1 from information_schema.columns where table_schema='public' and table_name='advertisements' and column_name='archived_at') as retiro_publicidad_instalado,
 to_regclass('public.account_lifecycle') is not null as ciclo_cuenta_ya_instalado,
 to_regprocedure('public.account_closure_readiness(uuid)') is not null as diagnostico_baja_ya_instalado,
 to_regprocedure('public.deactivate_account_lifecycle(uuid,uuid)') is not null as baja_ya_instalada,
 to_regprocedure('public.guard_account_payment_creation()') is not null as guarda_pagos_ya_instalada,
 to_regprocedure('public.guard_account_after_sales_creation()') is not null as guarda_reclamos_ya_instalada,
 to_regnamespace('ab_account_closure_trial') is null and to_regnamespace('ab_account_payment_trial') is null and to_regnamespace('ab_account_cases_trial') is null and to_regnamespace('ab_account_refund_trial') is null as ensayos_cuenta_limpiados;
