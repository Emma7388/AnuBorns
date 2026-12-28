-- ENSAYO TEMPORAL: tablas y cuentas ficticias, sin acceder a pagos reales.
begin;
create schema ab_account_payment_trial;
revoke all on schema ab_account_payment_trial from public,anon,authenticated;
create table ab_account_payment_trial.users(id uuid primary key);
create table ab_account_payment_trial.admin_users(user_id uuid);
create table ab_account_payment_trial.admin_user_controls(user_id uuid,status text);
create table ab_account_payment_trial.service_cancellation_requests(id uuid primary key,user_id uuid,kind text,status text,reviewed_by uuid);
create table ab_account_payment_trial.account_lifecycle(user_id uuid primary key,status text,disabled_at timestamptz,recover_until timestamptz,updated_at timestamptz default now());
create table ab_account_payment_trial.advertisement_payments(user_id uuid,status text);
create table ab_account_payment_trial.product_publication_payments(user_id uuid,status text);
create function ab_account_payment_trial.account_closure_readiness(p_actor uuid) returns jsonb language sql as $$
 select jsonb_build_object('compras_pendientes',0,'ventas_pendientes',0,'ventas_sin_vendedor_identificado',0,'reclamos_abiertos',0,'stock_por_decidir',0,'pagos_publicidad_pendientes',(select count(*) from ab_account_payment_trial.advertisement_payments where user_id=p_actor and status='pending'),'pagos_publicacion_pendientes',(select count(*) from ab_account_payment_trial.product_publication_payments where user_id=p_actor and status='pending'),'publicidades_vigentes_o_en_revision',0,'administrador_en_base',false);
$$;
-- CANDIDATO EN PREPARACIÓN: no instalar hasta completar y ensayar la baja.
-- Coordina únicamente la creación de comprobantes nuevos; permite actualizar
-- los existentes para no impedir la conciliación de pagos y reembolsos externos.
do $$
begin
  if to_regclass('ab_account_payment_trial.account_lifecycle') is null
     or to_regclass('ab_account_payment_trial.advertisement_payments') is null
     or to_regclass('ab_account_payment_trial.product_publication_payments') is null then
    raise exception 'account_payment_guard_precondition_failed';
  end if;
end;
$$;

-- La fila de cuenta se toma bajo el mismo bloqueo empleado por la baja.
create function ab_account_payment_trial.guard_account_payment_creation()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
  if new.user_id is null then raise exception 'account_not_available'; end if;
  insert into ab_account_payment_trial.account_lifecycle(user_id,status) values(new.user_id,'active')
    on conflict(user_id) do nothing;
  select status into v_status from ab_account_payment_trial.account_lifecycle where user_id=new.user_id for update;
  if v_status is distinct from 'active' then raise exception 'account_not_available'; end if;
  return new;
end;
$$;
revoke all on function ab_account_payment_trial.guard_account_payment_creation() from public,anon,authenticated;
create trigger account_guard_advertisement_payment before insert on ab_account_payment_trial.advertisement_payments
  for each row execute function ab_account_payment_trial.guard_account_payment_creation();
create trigger account_guard_publication_payment before insert on ab_account_payment_trial.product_publication_payments
  for each row execute function ab_account_payment_trial.guard_account_payment_creation();
-- CANDIDATO DE PRUEBA. No instalar: faltan coordinación de publicidad,
-- posventa, eventos externos y ensayos con transacciones simultáneas.
-- No borra datos ni programa una eliminación posterior.
alter table ab_account_payment_trial.service_cancellation_requests add column completed_at timestamptz;

-- La API debe verificar la identidad del administrador y los administradores
-- configurados externamente; esta función solo es ejecutable por el servidor.
create function ab_account_payment_trial.deactivate_account_lifecycle(p_request uuid,p_admin uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_request ab_account_payment_trial.service_cancellation_requests%rowtype;
  v_lifecycle ab_account_payment_trial.account_lifecycle%rowtype;
  v_readiness jsonb;
  v_key text;
  v_now timestamptz;
begin
  if p_request is null or p_admin is null then return 'unavailable'; end if;
  -- Coordinar con suspensiones y cambios del rol administrativo.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ab_account_payment_trial_roles',0));
  select * into v_request from ab_account_payment_trial.service_cancellation_requests where id=p_request for update;
  if not found or v_request.kind <> 'account' or v_request.user_id=p_admin then return 'unavailable'; end if;
  if v_request.completed_at is not null then return 'already_completed'; end if;
  if v_request.status <> 'reviewed' then return 'needs_review'; end if;
  perform 1 from ab_account_payment_trial.users where id=v_request.user_id for update;
  if not found then return 'unavailable'; end if;
  if exists(select 1 from ab_account_payment_trial.admin_users where user_id=v_request.user_id)
     or exists(select 1 from ab_account_payment_trial.admin_user_controls where user_id=v_request.user_id and status='suspended') then
    return 'needs_review';
  end if;
  -- Mismo registro que bloquea la reserva de compra antes de crear una orden.
  insert into ab_account_payment_trial.account_lifecycle(user_id,status) values(v_request.user_id,'active')
    on conflict(user_id) do nothing;
  select * into v_lifecycle from ab_account_payment_trial.account_lifecycle where user_id=v_request.user_id for update;
  if v_lifecycle.status <> 'active' then return 'needs_review'; end if;
  v_readiness := ab_account_payment_trial.account_closure_readiness(v_request.user_id);
  foreach v_key in array array['compras_pendientes','ventas_pendientes',
    'ventas_sin_vendedor_identificado','reclamos_abiertos','stock_por_decidir',
    'pagos_publicidad_pendientes','pagos_publicacion_pendientes',
    'publicidades_vigentes_o_en_revision'] loop
    -- Si falta un dato o su formato no es válido, no se confirma la baja.
    if pg_catalog.jsonb_typeof(v_readiness->v_key) is distinct from 'number'
       or (v_readiness->>v_key)::numeric <> 0 then return 'needs_review'; end if;
  end loop;
  if v_readiness->'administrador_en_base' is distinct from 'false'::jsonb then return 'needs_review'; end if;
  v_now := pg_catalog.clock_timestamp();
  update ab_account_payment_trial.account_lifecycle set status='inactive',disabled_at=v_now,
    recover_until=v_now+interval '2 months',updated_at=v_now where user_id=v_request.user_id;
  update ab_account_payment_trial.service_cancellation_requests set completed_at=v_now,reviewed_by=p_admin where id=p_request;
  return 'deactivated';
end;
$$;
revoke all on function ab_account_payment_trial.deactivate_account_lifecycle(uuid,uuid) from public,anon,authenticated;
grant execute on function ab_account_payment_trial.deactivate_account_lifecycle(uuid,uuid) to service_role;
insert into ab_account_payment_trial.users values ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002'),('10000000-0000-4000-8000-000000000003'),('10000000-0000-4000-8000-000000000004'),('10000000-0000-4000-8000-000000000005');
insert into ab_account_payment_trial.account_lifecycle(user_id,status) select id,'active' from ab_account_payment_trial.users;
insert into ab_account_payment_trial.service_cancellation_requests values
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','account','reviewed',null,null),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','account','reviewed',null,null),
 ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003','account','reviewed',null,null),
 ('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000004','account','reviewed',null,null);

-- El primer pago reserva la cuenta antes de que se intente su baja.
create function public.ab_account_payment_first(p_kind text) returns text language plpgsql security definer set search_path='' as $$
declare v_user uuid;
begin
 v_user:=case p_kind when 'advertisement' then '10000000-0000-4000-8000-000000000001'::uuid when 'publication' then '10000000-0000-4000-8000-000000000002'::uuid else null end;
 if v_user is null then raise exception 'invalid_trial'; end if;
 perform 1 from ab_account_payment_trial.account_lifecycle where user_id=v_user for update;perform pg_catalog.pg_sleep(4);
 if p_kind='advertisement' then insert into ab_account_payment_trial.advertisement_payments values(v_user,'pending'); else insert into ab_account_payment_trial.product_publication_payments values(v_user,'pending'); end if;
 return 'reserved';
end; $$;
create function public.ab_account_payment_close_second(p_kind text) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_start timestamptz:=pg_catalog.clock_timestamp();v_request uuid;v_result text;
begin
 v_request:=case p_kind when 'advertisement' then '30000000-0000-4000-8000-000000000001'::uuid when 'publication' then '30000000-0000-4000-8000-000000000002'::uuid else null end;
 if v_request is null then raise exception 'invalid_trial'; end if;
 v_result:=ab_account_payment_trial.deactivate_account_lifecycle(v_request,'10000000-0000-4000-8000-000000000005');
 return pg_catalog.jsonb_build_object('result',v_result,'wait_seconds',pg_catalog.round(extract(epoch from pg_catalog.clock_timestamp()-v_start)::numeric,2));
end; $$;

-- Segundo escenario: la baja adquiere el bloqueo antes del comprobante.
create function public.ab_account_payment_close_first(p_kind text) returns text language plpgsql security definer set search_path='' as $$
declare v_user uuid;v_request uuid;
begin
 v_user:=case p_kind when 'advertisement' then '10000000-0000-4000-8000-000000000003'::uuid when 'publication' then '10000000-0000-4000-8000-000000000004'::uuid else null end;
 v_request:=case p_kind when 'advertisement' then '30000000-0000-4000-8000-000000000003'::uuid when 'publication' then '30000000-0000-4000-8000-000000000004'::uuid else null end;
 if v_user is null then raise exception 'invalid_trial'; end if;
 perform 1 from ab_account_payment_trial.account_lifecycle where user_id=v_user for update;perform pg_catalog.pg_sleep(4);
 return ab_account_payment_trial.deactivate_account_lifecycle(v_request,'10000000-0000-4000-8000-000000000005');
end; $$;
create function public.ab_account_payment_second(p_kind text) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_start timestamptz:=pg_catalog.clock_timestamp();v_user uuid;v_result text:='unexpected_success';
begin
 v_user:=case p_kind when 'advertisement' then '10000000-0000-4000-8000-000000000003'::uuid when 'publication' then '10000000-0000-4000-8000-000000000004'::uuid else null end;
 if v_user is null then raise exception 'invalid_trial'; end if;
 begin
  if p_kind='advertisement' then insert into ab_account_payment_trial.advertisement_payments values(v_user,'pending'); else insert into ab_account_payment_trial.product_publication_payments values(v_user,'pending'); end if;
 exception when others then v_result:=sqlerrm; end;
 return pg_catalog.jsonb_build_object('result',v_result,'wait_seconds',pg_catalog.round(extract(epoch from pg_catalog.clock_timestamp()-v_start)::numeric,2));
end; $$;
revoke all on function public.ab_account_payment_first(text),public.ab_account_payment_close_second(text),public.ab_account_payment_close_first(text),public.ab_account_payment_second(text) from public,anon,authenticated;
grant execute on function public.ab_account_payment_first(text),public.ab_account_payment_close_second(text),public.ab_account_payment_close_first(text),public.ab_account_payment_second(text) to service_role;
commit;
select pg_notify('pgrst','reload schema');
select 'Ensayo de baja y pagos preparado' as resultado;
