-- Comprueba únicamente las cuatro cuentas ficticias del ensayo de pagos.
select right(a.user_id::text,1) as caso,
  a.status as estado_cuenta,
  (select count(*) from ab_account_payment_trial.advertisement_payments p where p.user_id=a.user_id) as pagos_publicidad,
  (select count(*) from ab_account_payment_trial.product_publication_payments p where p.user_id=a.user_id) as pagos_publicacion
from ab_account_payment_trial.account_lifecycle a
where a.user_id in (
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000003',
  '10000000-0000-4000-8000-000000000004'
)
order by a.user_id;
