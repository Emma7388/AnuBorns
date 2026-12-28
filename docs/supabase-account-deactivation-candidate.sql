-- CANDIDATO DE PRUEBA. No instalar: faltan coordinación de publicidad,
-- posventa, eventos externos y ensayos con transacciones simultáneas.
-- No borra datos ni programa una eliminación posterior.
begin;
alter table public.service_cancellation_requests add column completed_at timestamptz;

-- La API debe verificar la identidad del administrador y los administradores
-- configurados externamente; esta función solo es ejecutable por el servidor.
create function public.deactivate_account_lifecycle(p_request uuid,p_admin uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_request public.service_cancellation_requests%rowtype;
  v_lifecycle public.account_lifecycle%rowtype;
  v_readiness jsonb;
  v_key text;
  v_now timestamptz;
begin
  if p_request is null or p_admin is null then return 'unavailable'; end if;
  -- Coordinar con suspensiones y cambios del rol administrativo.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('anuborns_admin_roles',0));
  select * into v_request from public.service_cancellation_requests where id=p_request for update;
  if not found or v_request.kind <> 'account' or v_request.user_id=p_admin then return 'unavailable'; end if;
  if v_request.completed_at is not null then return 'already_completed'; end if;
  if v_request.status <> 'reviewed' then return 'needs_review'; end if;
  perform 1 from auth.users where id=v_request.user_id for update;
  if not found then return 'unavailable'; end if;
  if exists(select 1 from public.admin_users where user_id=v_request.user_id)
     or exists(select 1 from public.admin_user_controls where user_id=v_request.user_id and status='suspended') then
    return 'needs_review';
  end if;
  -- Mismo registro que bloquea la reserva de compra antes de crear una orden.
  insert into public.account_lifecycle(user_id,status) values(v_request.user_id,'active')
    on conflict(user_id) do nothing;
  select * into v_lifecycle from public.account_lifecycle where user_id=v_request.user_id for update;
  if v_lifecycle.status <> 'active' then return 'needs_review'; end if;
  v_readiness := public.account_closure_readiness(v_request.user_id);
  foreach v_key in array array['compras_pendientes','ventas_pendientes',
    'ventas_sin_vendedor_identificado','reclamos_abiertos','reembolsos_pendientes','stock_por_decidir',
    'pagos_publicidad_pendientes','pagos_publicacion_pendientes',
    'publicidades_vigentes_o_en_revision'] loop
    -- Si falta un dato o su formato no es válido, no se confirma la baja.
    if pg_catalog.jsonb_typeof(v_readiness->v_key) is distinct from 'number'
       or (v_readiness->>v_key)::numeric <> 0 then return 'needs_review'; end if;
  end loop;
  if v_readiness->'administrador_en_base' is distinct from 'false'::jsonb then return 'needs_review'; end if;
  v_now := pg_catalog.clock_timestamp();
  update public.account_lifecycle set status='inactive',disabled_at=v_now,
    recover_until=v_now+interval '2 months',updated_at=v_now where user_id=v_request.user_id;
  update public.service_cancellation_requests set completed_at=v_now,reviewed_by=p_admin where id=p_request;
  return 'deactivated';
end;
$$;
revoke all on function public.deactivate_account_lifecycle(uuid,uuid) from public,anon,authenticated;
grant execute on function public.deactivate_account_lifecycle(uuid,uuid) to service_role;
commit;
