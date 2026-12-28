-- Limpia exclusivamente los objetos ficticios del ensayo.
begin;
drop function if exists public.ab_account_trial_checkout_first();
drop function if exists public.ab_account_trial_close_second();
drop function if exists public.ab_account_trial_close_first();
drop function if exists public.ab_account_trial_checkout_second();
drop schema if exists ab_account_closure_trial cascade;
commit;
select pg_notify('pgrst','reload schema');
select to_regnamespace('ab_account_closure_trial') is null as ensayo_eliminado;
