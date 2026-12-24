-- Instala dos accesos temporales de ensayo, limitados al esquema ficticio.
-- Son SECURITY DEFINER pero sólo service_role puede ejecutarlos. No reciben
-- argumentos, no acceden a publicidades reales y no llaman a Mercado Pago.
-- CREATE FUNCTION sin OR REPLACE evita sobrescribir funciones existentes.
begin;

-- Usar un anuncio ficticio nuevo; el primero ya quedó reservado en el ensayo.
insert into ab_adv_concurrency_trial.advertisements(id, user_id, brand_name)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Prueba paralela');

create function public.ab_adv_trial_hold_and_reserve()
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from ab_adv_concurrency_trial.advertisements
    where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' for update;
  if not found then raise exception 'test_fixture_missing'; end if;
  -- Da tiempo a que la segunda solicitud intente bloquear la misma fila.
  perform pg_catalog.pg_sleep(8);
  perform ab_adv_concurrency_trial.begin_advertisement_payment(
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  return 'reserved';
end;
$$;

create function public.ab_adv_trial_competing_reservation()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_start timestamptz := pg_catalog.clock_timestamp();
  v_result text := 'unexpected_success';
begin
  begin
    perform ab_adv_concurrency_trial.begin_advertisement_payment(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  exception when others then
    v_result := sqlerrm;
  end;
  return pg_catalog.jsonb_build_object(
    'result', v_result,
    'wait_seconds', pg_catalog.round(extract(epoch from pg_catalog.clock_timestamp() - v_start)::numeric, 2)
  );
end;
$$;

revoke all on function public.ab_adv_trial_hold_and_reserve() from public, anon, authenticated;
revoke all on function public.ab_adv_trial_competing_reservation() from public, anon, authenticated;
grant execute on function public.ab_adv_trial_hold_and_reserve() to service_role;
grant execute on function public.ab_adv_trial_competing_reservation() to service_role;
commit;

-- Auditoría sin datos de usuarios; false para anon/authenticated y true para service_role.
select
  has_function_privilege('anon', 'public.ab_adv_trial_hold_and_reserve()', 'EXECUTE') as anon_ejecuta,
  has_function_privilege('authenticated', 'public.ab_adv_trial_hold_and_reserve()', 'EXECUTE') as authenticated_ejecuta,
  has_function_privilege('service_role', 'public.ab_adv_trial_hold_and_reserve()', 'EXECUTE') as service_role_ejecuta,
  has_function_privilege('anon', 'public.ab_adv_trial_competing_reservation()', 'EXECUTE') as anon_compite,
  has_function_privilege('authenticated', 'public.ab_adv_trial_competing_reservation()', 'EXECUTE') as authenticated_compite,
  has_function_privilege('service_role', 'public.ab_adv_trial_competing_reservation()', 'EXECUTE') as service_role_compite;
