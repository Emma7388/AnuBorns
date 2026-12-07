-- Normaliza títulos históricos escritos completamente en minúscula.
-- Conserva marcas, siglas y títulos con mayúsculas intencionales.
-- Ejecutar una sola vez en Supabase SQL Editor después de desplegar el código.

begin;

update public.products
set title = upper(left(title, 1)) || substr(title, 2)
where title = lower(title)
  and left(title, 1) ~ '[[:alpha:]]';

commit;

-- Verificación: no debe devolver títulos que comiencen con letra minúscula.
select id, title
from public.products
where left(title, 1) ~ '[[:lower:]]'
order by created_at desc;
