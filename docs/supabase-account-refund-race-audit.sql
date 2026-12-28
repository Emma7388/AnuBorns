-- Consulta únicamente las cuentas e intentos ficticios del ensayo.
select right(a.user_id::text,1) as caso,a.status as estado_cuenta,
  (select count(*) from ab_account_refund_trial.after_sales_refund_intents r where r.seller_id=a.user_id) as intentos,
  (select max(r.status) from ab_account_refund_trial.after_sales_refund_intents r where r.seller_id=a.user_id) as estado_intento
from ab_account_refund_trial.account_lifecycle a
where a.user_id in ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002')
order by a.user_id;
