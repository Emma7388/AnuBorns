-- Corrección incremental de la política INSERT del bucket de publicidad.
-- La ruta de la aplicación es <usuario>/<publicidad>/<archivo>; foldername
-- devuelve sólo las dos carpetas, no el nombre del archivo.
-- No borra ni modifica imágenes, publicidades ni comprobantes existentes.
begin;

drop policy if exists advertisement_images_insert_own on storage.objects;
create policy advertisement_images_insert_own on storage.objects for insert to authenticated
with check (
  bucket_id = 'advertisement-images'
  and (storage.foldername(name))[1] = auth.uid()::text
  and array_length(storage.foldername(name), 1) = 2
  and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
);

commit;

-- Comprobación de sólo lectura: devuelve la definición efectiva de la política.
select policyname, roles, cmd, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and policyname = 'advertisement_images_insert_own';
