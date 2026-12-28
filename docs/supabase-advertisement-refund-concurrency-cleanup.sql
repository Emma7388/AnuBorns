-- Verifica ambos resultados ficticios y limpia solo si coinciden.
begin;
do $$
begin
  if (select count(*) from ab_adv_refund_trial.advertisements) <> 2
     or (select count(*) from ab_adv_refund_trial.advertisements
         where id in ('10000000-0000-4000-8000-000000000001',
                      '10000000-0000-4000-8000-000000000002')
           and status = 'cancelled') <> 2
     or (select count(*) from ab_adv_refund_trial.advertisement_payments) <> 2
     or (select count(*) from ab_adv_refund_trial.advertisement_payments
         where id in ('20000000-0000-4000-8000-000000000001',
                      '20000000-0000-4000-8000-000000000002')
           and status = 'refunded') <> 2
     or (select count(*) from ab_adv_refund_trial.advertisement_payment_attempts) <> 2
     or (select count(*) from ab_adv_refund_trial.advertisement_payment_attempts
         where payment_id in ('fixture-1', 'fixture-2') and status = 'refunded') <> 2 then
    raise exception 'Resultado inesperado: no se limpió el ensayo';
  end if;
end;
$$;

drop function public.ab_adv_trial_review(integer, boolean);
drop function public.ab_adv_trial_refund(integer, boolean);
drop schema ab_adv_refund_trial cascade;
commit;

select pg_notify('pgrst', 'reload schema');
select to_regnamespace('ab_adv_refund_trial') is null as ensayo_eliminado;
