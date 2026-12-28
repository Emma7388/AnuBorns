-- Elimina solo las funciones y tablas ficticias del ensayo.
begin;
drop function if exists public.ab_account_refund_first();
drop function if exists public.ab_account_refund_close_second();
drop function if exists public.ab_account_refund_close_first();
drop function if exists public.ab_account_refund_second();
drop schema if exists ab_account_refund_trial cascade;
commit;
select pg_notify('pgrst','reload schema');
select to_regnamespace('ab_account_refund_trial') is null as ensayo_eliminado;
