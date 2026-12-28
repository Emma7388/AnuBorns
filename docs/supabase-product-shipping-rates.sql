-- MIGRACIÓN PREPARADA: no inventa precios de envío ni altera órdenes históricas.
-- Las publicaciones antiguas con envío deberán recibir tarifas del vendedor.
begin;
do $$
declare v_columns text[];
begin
  if to_regclass('public.account_lifecycle') is null or to_regclass('public.catalog_products') is null
     or to_regclass('public.products') is null or to_regclass('public.categories') is null then
    raise exception 'shipping_schema_precondition_failed';
  end if;
  if exists(select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name in ('locations','shipping_rates')) then
    raise exception 'shipping_columns_already_exist';
  end if;
  select array_agg(column_name::text order by ordinal_position) into v_columns
  from information_schema.columns where table_schema='public' and table_name='catalog_products';
  if v_columns is distinct from array['id','user_id','title','description','price','currency','image_url','location','delivery_methods','seller_name','stock','publication_type','publication_status','publication_expires_at','created_at','category_slug','category_name']::text[]
     or position('account_lifecycle' in pg_catalog.pg_get_viewdef('public.catalog_products'::regclass,true))=0
     or not has_table_privilege('anon','public.catalog_products','SELECT')
     or has_table_privilege('anon','public.products','SELECT') then
    raise exception 'shipping_catalog_precondition_failed';
  end if;
end;
$$;

-- locations admite NULL para que las publicaciones de clientes antiguos no fallen.
alter table public.products add column locations text[],
  add column shipping_rates jsonb not null default '{}'::jsonb;

-- No se actualizan filas existentes: la aplicación usa location como respaldo
-- hasta que el vendedor edite cobertura y tarifas. Una tarifa vacía no es $0.
alter table public.products add constraint products_locations_valid_check
  check (locations is null or (cardinality(locations) between 1 and 3 and locations <@ array['CAMPANA','ZARATE','LIMA']::text[])),
  add constraint products_shipping_rates_object_check check (jsonb_typeof(shipping_rates)='object');

-- Se conservan columnas, filtros y privacidad de la vista; se agregan solo
-- zonas y precios, sin incluir datos de contacto ni dirección personal.
create or replace view public.catalog_products with (security_barrier=true,security_invoker=false) as
select p.id,p.user_id,p.title,p.description,p.price,p.currency,p.image_url,p.location,p.delivery_methods,
  p.seller_name,p.stock,p.publication_type,p.publication_status,p.publication_expires_at,p.created_at,
  c.slug as category_slug,c.name as category_name,p.locations,p.shipping_rates
from public.products p left join public.categories c on c.id=p.category_id
where p.publication_status='active' and p.stock>0
  and (p.publication_type='permanent' or p.publication_expires_at>now())
  and not exists(select 1 from public.account_lifecycle l where l.user_id=p.user_id and l.status='inactive');

do $$
begin
  if has_table_privilege('anon','public.products','SELECT')
     or not has_table_privilege('anon','public.catalog_products','SELECT')
     or exists(select 1 from information_schema.columns where table_schema='public' and table_name='catalog_products' and column_name in ('contact','pickup_address')) then
    raise exception 'shipping_catalog_privacy_failed';
  end if;
end;
$$;
commit;
select pg_notify('pgrst','reload schema');
select count(*) filter (where coalesce(delivery_methods,array[]::text[]) @> array['envio']::text[] and shipping_rates='{}'::jsonb) as publicaciones_con_envio_sin_tarifa,
       count(*) filter (where locations is null) as publicaciones_con_cobertura_legacy
from public.products;
