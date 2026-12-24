-- Sesión B: iniciarla mientras la sesión A conserva el bloqueo de prueba.
-- Se registra el resultado y la espera únicamente en el esquema aislado.
do $$
declare
  v_start timestamptz := clock_timestamp();
  v_result text := 'unexpected_success';
begin
  begin
    perform ab_adv_concurrency_trial.begin_advertisement_payment(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    );
  exception when others then
    v_result := sqlerrm;
  end;
  insert into ab_adv_concurrency_trial.results(result, wait_seconds)
    values (v_result, round(extract(epoch from clock_timestamp() - v_start)::numeric, 2));
end;
$$;

select result, wait_seconds from ab_adv_concurrency_trial.results;
