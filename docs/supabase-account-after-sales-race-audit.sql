-- Comprueba únicamente los casos y cuentas ficticios del ensayo.
select right(a.user_id::text,1) as caso,a.status as estado_cuenta,
  (select count(*) from ab_account_cases_trial.after_sales_cases c where c.seller_id=a.user_id) as reclamos,
  (select max(c.status) from ab_account_cases_trial.after_sales_cases c where c.seller_id=a.user_id) as estado_reclamo
from ab_account_cases_trial.account_lifecycle a
where a.user_id in ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003')
order by a.user_id;
