-- Adds the new product categories and refreshes icon paths.
-- Safe to run multiple times in Supabase SQL editor.
insert into public.categories (name, slug, icon)
values
  ('Plomería', 'plomeria', '/icons/Plomeria.svg'),
  ('Cocina', 'cocina', '/icons/cocina.svg')
on conflict (slug) do update
set name = excluded.name,
    icon = excluded.icon,
    updated_at = now();
