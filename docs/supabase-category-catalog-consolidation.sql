-- Consolida categorías antiguas dentro del catálogo vigente.
-- Ejecutar una sola vez en Supabase SQL Editor después de desplegar el código.
-- Conserva los productos existentes: solo actualiza su category_id.

begin;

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
        ('vehiculos', 'automoviles-y-accesorios')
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

-- Verificación: debe devolver únicamente las seis categorías canónicas.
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
  'automoviles-y-accesorios'
)
order by slug;
