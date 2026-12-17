-- Catálogo público mínimo: evita exponer contacto y dirección de retiro por REST.
-- Ejecutar una sola vez en Supabase SQL Editor después del despliegue compatible.
begin;

alter table public.products enable row level security;

-- El navegador ya no puede consultar filas completas de productos ajenos.
drop policy if exists products_select_public on public.products;
drop policy if exists products_select_own on public.products;
create policy products_select_own
  on public.products
  for select
  to authenticated
  using (auth.uid() = user_id);

revoke all on table public.products from anon;
grant select on table public.products to authenticated;

-- Esta vista es el único catálogo anónimo. Deliberadamente excluye contact y
-- pickup_address: ambos sólo viajan en los comprobantes privados post-compra.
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
  p.locations,
  p.shipping_rates,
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
  and (p.publication_type = 'permanent' or p.publication_expires_at > now());

revoke all on table public.catalog_products from public;
grant select on table public.catalog_products to anon, authenticated;

commit;

-- Verificación: ambos campos personales deben quedar ausentes de la vista.
select
  not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'catalog_products'
      and column_name in ('contact', 'pickup_address')
  ) as catalogo_sin_contacto_ni_direccion,
  has_table_privilege('anon', 'public.products', 'SELECT') as anon_puede_leer_tabla_privada,
  has_table_privilege('anon', 'public.catalog_products', 'SELECT') as anon_puede_leer_catalogo_publico;
