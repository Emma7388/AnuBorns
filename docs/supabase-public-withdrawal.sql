-- Bandeja privada de solicitudes públicas; no realiza pagos ni modifica órdenes.
-- Coordinar su instalación con el despliegue de la aplicación compatible.
begin;
create table if not exists public.public_withdrawal_requests (
  id uuid primary key,
  contact_email text not null check (char_length(contact_email) between 3 and 254),
  purchase_reference text not null check (char_length(purchase_reference) between 1 and 160),
  detail text not null default '' check (char_length(detail) <= 1000),
  status text not null default 'new' check (status in ('new', 'reviewed')),
  created_at timestamptz not null default now()
);
-- Una misma bandeja distingue solicitudes de compra y de baja de servicio.
alter table public.public_withdrawal_requests
  add column if not exists request_kind text not null default 'purchase'
  check (request_kind in ('purchase', 'service'));
alter table public.public_withdrawal_requests enable row level security;
revoke all on public.public_withdrawal_requests from public, anon, authenticated;
grant select, insert, update on public.public_withdrawal_requests to service_role;
commit;
select pg_notify('pgrst', 'reload schema');
