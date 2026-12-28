-- Elimina exclusivamente funciones y tablas ficticias del ensayo.
begin;
drop function if exists public.ab_account_payment_first(text);
drop function if exists public.ab_account_payment_close_second(text);
drop function if exists public.ab_account_payment_close_first(text);
drop function if exists public.ab_account_payment_second(text);
drop schema if exists ab_account_payment_trial cascade;
commit;
select pg_notify('pgrst','reload schema');
select to_regnamespace('ab_account_payment_trial') is null as ensayo_eliminado;
