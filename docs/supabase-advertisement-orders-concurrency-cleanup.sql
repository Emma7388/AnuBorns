-- Elimina únicamente los accesos y el esquema ficticio del ensayo.
begin;
drop function if exists public.ab_retire_hold_trial();
drop function if exists public.ab_retire_compete_trial();
drop schema if exists ab_retire_concurrency_trial cascade;
commit;
select pg_notify('pgrst','reload schema');
select to_regnamespace('ab_retire_concurrency_trial') is null as ensayo_eliminado;
