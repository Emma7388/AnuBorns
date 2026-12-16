-- Consolida categorías antiguas dentro del catálogo vigente.
-- Ejecutar una sola vez en Supabase SQL Editor después de desplegar el código.
-- Conserva los productos existentes: solo actualiza su category_id.

begin;

-- Asegura las nueve categorías que Compra y Vender muestran antes de migrar
-- referencias históricas. No elimina productos ni cambia categorías vigentes.
insert into public.categories (name, slug, icon)
values
  ('Hogar', 'hogar', '/category-buttons/hogar.svg'),
  ('Electrodomésticos', 'electrodomesticos', '/category-buttons/electrodomesticos-y-tecnologia.svg'),
  ('Tecnología', 'tecnologia', '/icons/destacado.svg'),
  ('Automóviles y accesorios', 'automoviles-y-accesorios', '/category-buttons/automoviles-y-accesorios.svg'),
  ('Belleza y cuidado personal', 'belleza-y-cuidado-personal', '/category-buttons/belleza-y-cuidado-personal.svg'),
  ('Artículos para mascotas', 'articulos-para-mascotas', '/category-buttons/mascotas.svg'),
  ('Deportes', 'deportes', '/category-buttons/deportes.svg'),
  ('Jardín y exteriores', 'jardin-y-exteriores', '/category-buttons/jardin-y-exteriores.svg'),
  ('Moda y calzado', 'moda-y-calzado', '/category-buttons/moda-y-calzado.svg')
on conflict (slug) do update
set name = excluded.name,
    icon = excluded.icon;

do $$
declare
  mapping record;
  legacy_category_id uuid;
  canonical_category_id uuid;
begin
  for mapping in
    select *
    from (
      values
        ('moda', 'moda-y-calzado'),
        ('cuidado-personal', 'belleza-y-cuidado-personal'),
        ('deporte', 'deportes'),
        ('dispositivos', 'tecnologia'),
        ('mascotas', 'articulos-para-mascotas'),
        ('vehiculos', 'automoviles-y-accesorios'),
        ('plomeria', 'hogar'),
        ('cocina', 'electrodomesticos')
    ) as mappings(legacy_slug, canonical_slug)
  loop
    select id into legacy_category_id
    from public.categories
    where slug = mapping.legacy_slug;

    select id into canonical_category_id
    from public.categories
    where slug = mapping.canonical_slug;

    if legacy_category_id is not null and canonical_category_id is null then
      raise exception 'No existe la categoría canónica %', mapping.canonical_slug;
    end if;

    if legacy_category_id is not null then
      update public.products
      set category_id = canonical_category_id
      where category_id = legacy_category_id;

      delete from public.categories
      where id = legacy_category_id;
    end if;
  end loop;
end;
$$;

commit;

-- Verificación: no debe devolver categorías anteriores.
select name, slug, icon
from public.categories
where slug in (
  'moda',
  'moda-y-calzado',
  'cuidado-personal',
  'belleza-y-cuidado-personal',
  'deporte',
  'deportes',
  'dispositivos',
  'tecnologia',
  'mascotas',
  'articulos-para-mascotas',
  'vehiculos',
  'automoviles-y-accesorios',
  'plomeria',
  'cocina'
)
order by slug;
