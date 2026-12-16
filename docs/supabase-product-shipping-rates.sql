-- Cobertura múltiple y tarifas de envío por ciudad.
-- Ejecutar UNA VEZ en Supabase SQL Editor, después de las migraciones de productos y checkout.
-- No modifica órdenes históricas: sólo prepara publicaciones presentes y futuras.

alter table public.products
  add column if not exists locations text[],
  add column if not exists shipping_rates jsonb not null default '{}'::jsonb;

-- Las publicaciones antiguas tenían una sola columna location. Se preservan como cobertura inicial.
update public.products
set locations = case upper(coalesce(location, ''))
  when 'TODAS' then array['CAMPANA', 'ZARATE', 'LIMA']::text[]
  when 'CAMPANA' then array['CAMPANA']::text[]
  when 'ZARATE' then array['ZARATE']::text[]
  when 'LIMA' then array['LIMA']::text[]
  else array['CAMPANA']::text[]
end
where locations is null or cardinality(locations) = 0;

-- Compatibilidad: los envíos publicados antes de esta función quedan con tarifa $0
-- hasta que el vendedor los edite y elija sus importes.
update public.products
set shipping_rates = case
  when coalesce(delivery_methods, array[]::text[]) @> array['envio']::text[] then
    jsonb_strip_nulls(jsonb_build_object(
      'CAMPANA', case when locations @> array['CAMPANA']::text[] then 0 else null end,
      'ZARATE', case when locations @> array['ZARATE']::text[] then 0 else null end,
      'LIMA', case when locations @> array['LIMA']::text[] then 0 else null end
    ))
  else '{}'::jsonb
end
where shipping_rates is null or shipping_rates = '{}'::jsonb;

alter table public.products
  alter column locations set not null;

alter table public.products
  drop constraint if exists products_locations_valid_check,
  add constraint products_locations_valid_check
    check (
      cardinality(locations) between 1 and 3
      and locations <@ array['CAMPANA', 'ZARATE', 'LIMA']::text[]
    ),
  drop constraint if exists products_shipping_rates_object_check,
  add constraint products_shipping_rates_object_check
    check (jsonb_typeof(shipping_rates) = 'object');

comment on column public.products.locations is
  'Ciudades cubiertas por la publicación: CAMPANA, ZARATE y/o LIMA.';
comment on column public.products.shipping_rates is
  'Objeto JSON con costo ARS por ciudad; el servidor de checkout vuelve a validarlo y aplica un máximo de $5000.';
