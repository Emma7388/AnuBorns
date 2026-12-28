-- Solo consulta datos ficticios del ensayo de baja y compra.
select
  (select status from ab_account_closure_trial.account_lifecycle where user_id='10000000-0000-4000-8000-000000000001') as vendedor_compra_primero,
  (select count(*) from ab_account_closure_trial.order_items where seller_user_id='10000000-0000-4000-8000-000000000001') as ordenes_compra_primero,
  (select status from ab_account_closure_trial.account_lifecycle where user_id='10000000-0000-4000-8000-000000000003') as vendedor_baja_primero,
  (select count(*) from ab_account_closure_trial.order_items where seller_user_id='10000000-0000-4000-8000-000000000003') as ordenes_baja_primero,
  (select completed_at is not null from ab_account_closure_trial.service_cancellation_requests where id='30000000-0000-4000-8000-000000000002') as baja_ficticia_registrada;
