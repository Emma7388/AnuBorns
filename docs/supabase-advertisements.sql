-- Publicidad paga de Nuestras firmas.
-- Ejecutar despues de desplegar el codigo compatible. Es incremental e idempotente.
-- No reutiliza product_publication_payments: la publicidad tiene otro importe,
-- ciclo de revision y visibilidad publica.

begin;

create table if not exists public.advertisements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  brand_name text not null check (char_length(btrim(brand_name)) between 2 and 80),
  image_url text,
  link_to_catalog boolean not null default false,
  status text not null default 'draft' check (status in (
    'draft', 'awaiting_payment', 'paid_pending_material', 'pending_review',
    'approved', 'rejected', 'expired', 'cancelled'
  )),
  starts_at timestamptz,
  expires_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists advertisements_owner_created_idx
  on public.advertisements(user_id, created_at desc);
create index if not exists advertisements_public_idx
  on public.advertisements(status, expires_at desc);

create table if not exists public.advertisement_payments (
  id uuid primary key default gen_random_uuid(),
  advertisement_id uuid not null references public.advertisements(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount numeric(14,2) not null default 5000 check (amount = 5000),
  currency text not null default 'ARS' check (currency = 'ARS'),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled', 'refunded')),
  preference_id text,
  payment_id text,
  payment_status text,
  payment_detail text,
  init_point text,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists advertisement_payments_one_pending_idx
  on public.advertisement_payments(advertisement_id) where status = 'pending';
create unique index if not exists advertisement_payments_preference_idx
  on public.advertisement_payments(preference_id) where preference_id is not null;
create unique index if not exists advertisement_payments_payment_idx
  on public.advertisement_payments(payment_id) where payment_id is not null;
create index if not exists advertisement_payments_owner_created_idx
  on public.advertisement_payments(user_id, created_at desc);

create or replace function public.set_advertisements_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists advertisements_set_updated_at on public.advertisements;
create trigger advertisements_set_updated_at before update on public.advertisements
for each row execute function public.set_advertisements_updated_at();

drop trigger if exists advertisement_payments_set_updated_at on public.advertisement_payments;
create trigger advertisement_payments_set_updated_at before update on public.advertisement_payments
for each row execute function public.set_advertisements_updated_at();

alter table public.advertisements enable row level security;
alter table public.advertisement_payments enable row level security;

drop policy if exists advertisements_select_own on public.advertisements;
create policy advertisements_select_own on public.advertisements for select using (auth.uid() = user_id);
drop policy if exists advertisement_payments_select_own on public.advertisement_payments;
create policy advertisement_payments_select_own on public.advertisement_payments for select using (auth.uid() = user_id);

-- Toda escritura pasa por APIs server-side autenticadas; el frontend no puede
-- aprobar, fechar ni modificar comprobantes por cuenta propia.
revoke insert, update, delete on public.advertisements from public, anon, authenticated;
revoke insert, update, delete on public.advertisement_payments from public, anon, authenticated;
grant select, insert, update, delete on public.advertisements to service_role;
grant select, insert, update, delete on public.advertisement_payments to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('advertisement-images', 'advertisement-images', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists advertisement_images_insert_own on storage.objects;
create policy advertisement_images_insert_own on storage.objects for insert to authenticated
with check (
  bucket_id = 'advertisement-images'
  and (storage.foldername(name))[1] = auth.uid()::text
  -- foldername excluye el archivo: la ruta tiene carpetas usuario y publicidad.
  and array_length(storage.foldername(name), 1) = 2
  and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
);
drop policy if exists advertisement_images_update_own on storage.objects;
create policy advertisement_images_update_own on storage.objects for update to authenticated
using (bucket_id = 'advertisement-images' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'advertisement-images' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists advertisement_images_delete_own on storage.objects;
create policy advertisement_images_delete_own on storage.objects for delete to authenticated
using (bucket_id = 'advertisement-images' and (storage.foldername(name))[1] = auth.uid()::text);

commit;

-- Auditoria de solo lectura: debe devolver true en los permisos de service_role.
select
  (select count(*) from public.advertisements) as advertisements,
  (select count(*) from public.advertisement_payments) as payment_receipts,
  has_table_privilege('service_role', 'public.advertisements', 'INSERT, UPDATE, DELETE') as advertisements_server_write,
  has_table_privilege('authenticated', 'public.advertisements', 'INSERT, UPDATE, DELETE') as advertisements_client_write;
