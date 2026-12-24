-- Auditoría del ensayo aislado: no modifica el esquema ni los datos reales.
select
  (select count(*) from ab_adv_concurrency_trial.advertisements) as anuncios_prueba,
  (select count(*) from ab_adv_concurrency_trial.advertisement_payments) as comprobantes_prueba,
  (select count(*) from ab_adv_concurrency_trial.advertisement_payments where status = 'pending') as pendientes_prueba,
  (select count(*) from ab_adv_concurrency_trial.results where result = 'advertisement_not_payable' and wait_seconds >= 1) as rechazos_tras_espera,
  (select count(*) from ab_adv_concurrency_trial.results where result <> 'advertisement_not_payable' or wait_seconds < 1) as resultados_a_revisar;
