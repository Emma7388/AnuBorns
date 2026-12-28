-- Elimina exclusivamente el esquema y funciones ficticios.
begin;
drop function if exists public.ab_account_cases_first();
drop function if exists public.ab_account_cases_close_second();
drop function if exists public.ab_account_cases_close_first();
drop function if exists public.ab_account_cases_second();
drop schema if exists ab_account_cases_trial cascade;
commit;
select pg_notify('pgrst','reload schema');
select to_regnamespace('ab_account_cases_trial') is null as ensayo_eliminado;
