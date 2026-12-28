-- Verifica la reserva ficticia antes de eliminar los objetos del ensayo.
begin;
do $$
begin
  if (select count(*) from ab_adv_concurrency_trial.advertisements) <> 2
     or (select count(*) from ab_adv_concurrency_trial.advertisements
         where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
           and status = 'awaiting_payment') <> 1
     or (select count(*) from ab_adv_concurrency_trial.advertisement_payments) <> 1
     or (select count(*) from ab_adv_concurrency_trial.advertisement_payments
         where advertisement_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
           and status = 'pending') <> 1 then
    raise exception 'Resultado inesperado: no se limpió el ensayo';
  end if;
end;
$$;
drop function public.ab_adv_trial_hold_and_reserve();
drop function public.ab_adv_trial_competing_reservation();
drop schema ab_adv_concurrency_trial cascade;
commit;
select pg_notify('pgrst', 'reload schema');
select to_regnamespace('ab_adv_concurrency_trial') is null as ensayo_eliminado;
