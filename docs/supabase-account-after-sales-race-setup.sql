-- ENSAYO TEMPORAL: solo tablas y cuentas ficticias, no operaciones reales.
begin;
create schema ab_account_cases_trial;
revoke all on schema ab_account_cases_trial from public,anon,authenticated;
create table ab_account_cases_trial.users(id uuid primary key);
create table ab_account_cases_trial.admin_users(user_id uuid);
create table ab_account_cases_trial.admin_user_controls(user_id uuid,status text);
create table ab_account_cases_trial.service_cancellation_requests(id uuid primary key,user_id uuid,kind text,status text,reviewed_by uuid);
create table ab_account_cases_trial.account_lifecycle(user_id uuid primary key,status text,disabled_at timestamptz,recover_until timestamptz,updated_at timestamptz default now());
create table ab_account_cases_trial.after_sales_cases(buyer_id uuid,seller_id uuid,status text default 'requested',resume_status text);
create table ab_account_cases_trial.after_sales_refund_intents(seller_id uuid,status text);
create function ab_account_cases_trial.account_closure_readiness(p_actor uuid) returns jsonb language sql as $$
 select jsonb_build_object('compras_pendientes',0,'ventas_pendientes',0,'ventas_sin_vendedor_identificado',0,'reclamos_abiertos',(select count(*) from ab_account_cases_trial.after_sales_cases where buyer_id=p_actor or seller_id=p_actor),'reembolsos_pendientes',(select count(*) from ab_account_cases_trial.after_sales_refund_intents where seller_id=p_actor and status <> 'confirmed'),'stock_por_decidir',0,'pagos_publicidad_pendientes',0,'pagos_publicacion_pendientes',0,'publicidades_vigentes_o_en_revision',0,'administrador_en_base',false);
$$;
-- CANDIDATO: no instalar hasta integrar y ensayar el circuito de baja completo.
-- Un reclamo no se rechaza por una cuenta inactiva: pasa a revisión humana.
do $$
begin
  if to_regclass('ab_account_cases_trial.account_lifecycle') is null or to_regclass('ab_account_cases_trial.after_sales_cases') is null
     or to_regclass('ab_account_cases_trial.after_sales_refund_intents') is null then
    raise exception 'account_after_sales_guard_precondition_failed';
  end if;
end;
$$;
create function ab_account_cases_trial.guard_account_after_sales_creation()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.buyer_id is null or new.seller_id is null then raise exception 'account_not_available'; end if;
  -- Orden estable compartido con checkout evita inversiones entre cuentas.
  insert into ab_account_cases_trial.account_lifecycle(user_id,status)
    select actor,'active' from (select new.buyer_id as actor union select new.seller_id) actors
    order by actor on conflict(user_id) do nothing;
  perform lifecycle.user_id from ab_account_cases_trial.account_lifecycle lifecycle
    where lifecycle.user_id in(new.buyer_id,new.seller_id) order by lifecycle.user_id for update;
  if exists(select 1 from ab_account_cases_trial.account_lifecycle lifecycle
    where lifecycle.user_id in(new.buyer_id,new.seller_id) and lifecycle.status <> 'active') then
    -- El administrador interviene; no se reanuda automáticamente un vendedor inactivo.
    new.status := 'needs_review';
    new.resume_status := null;
  end if;
  return new;
end;
$$;
revoke all on function ab_account_cases_trial.guard_account_after_sales_creation() from public,anon,authenticated;
create trigger account_guard_after_sales_creation before insert on ab_account_cases_trial.after_sales_cases
  for each row execute function ab_account_cases_trial.guard_account_after_sales_creation();

-- Impide iniciar un nuevo reembolso desde una cuenta ya desactivada.
-- No restringe actualizar intentos existentes ni recibir eventos externos.
create function ab_account_cases_trial.guard_account_refund_creation()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
  if new.seller_id is null then raise exception 'account_not_available'; end if;
  insert into ab_account_cases_trial.account_lifecycle(user_id,status) values(new.seller_id,'active')
    on conflict(user_id) do nothing;
  select status into v_status from ab_account_cases_trial.account_lifecycle where user_id=new.seller_id for update;
  if v_status is distinct from 'active' then raise exception 'account_not_available'; end if;
  return new;
end;
$$;
revoke all on function ab_account_cases_trial.guard_account_refund_creation() from public,anon,authenticated;
create trigger account_guard_refund_creation before insert on ab_account_cases_trial.after_sales_refund_intents
  for each row execute function ab_account_cases_trial.guard_account_refund_creation();
-- CANDIDATO DE PRUEBA. No instalar: faltan coordinación de publicidad,
-- posventa, eventos externos y ensayos con transacciones simultáneas.
-- No borra datos ni programa una eliminación posterior.
alter table ab_account_cases_trial.service_cancellation_requests add column completed_at timestamptz;

-- La API debe verificar la identidad del administrador y los administradores
-- configurados externamente; esta función solo es ejecutable por el servidor.
create function ab_account_cases_trial.deactivate_account_lifecycle(p_request uuid,p_admin uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_request ab_account_cases_trial.service_cancellation_requests%rowtype;
  v_lifecycle ab_account_cases_trial.account_lifecycle%rowtype;
  v_readiness jsonb;
  v_key text;
  v_now timestamptz;
begin
  if p_request is null or p_admin is null then return 'unavailable'; end if;
  -- Coordinar con suspensiones y cambios del rol administrativo.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ab_account_cases_trial_roles',0));
  select * into v_request from ab_account_cases_trial.service_cancellation_requests where id=p_request for update;
  if not found or v_request.kind <> 'account' or v_request.user_id=p_admin then return 'unavailable'; end if;
  if v_request.completed_at is not null then return 'already_completed'; end if;
  if v_request.status <> 'reviewed' then return 'needs_review'; end if;
  perform 1 from ab_account_cases_trial.users where id=v_request.user_id for update;
  if not found then return 'unavailable'; end if;
  if exists(select 1 from ab_account_cases_trial.admin_users where user_id=v_request.user_id)
     or exists(select 1 from ab_account_cases_trial.admin_user_controls where user_id=v_request.user_id and status='suspended') then
    return 'needs_review';
  end if;
  -- Mismo registro que bloquea la reserva de compra antes de crear una orden.
  insert into ab_account_cases_trial.account_lifecycle(user_id,status) values(v_request.user_id,'active')
    on conflict(user_id) do nothing;
  select * into v_lifecycle from ab_account_cases_trial.account_lifecycle where user_id=v_request.user_id for update;
  if v_lifecycle.status <> 'active' then return 'needs_review'; end if;
  v_readiness := ab_account_cases_trial.account_closure_readiness(v_request.user_id);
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
  update ab_account_cases_trial.account_lifecycle set status='inactive',disabled_at=v_now,
    recover_until=v_now+interval '2 months',updated_at=v_now where user_id=v_request.user_id;
  update ab_account_cases_trial.service_cancellation_requests set completed_at=v_now,reviewed_by=p_admin where id=p_request;
  return 'deactivated';
end;
$$;
revoke all on function ab_account_cases_trial.deactivate_account_lifecycle(uuid,uuid) from public,anon,authenticated;
grant execute on function ab_account_cases_trial.deactivate_account_lifecycle(uuid,uuid) to service_role;
insert into ab_account_cases_trial.users values ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002'),('10000000-0000-4000-8000-000000000003'),('10000000-0000-4000-8000-000000000004'),('10000000-0000-4000-8000-000000000005');
insert into ab_account_cases_trial.account_lifecycle(user_id,status) select id,'active' from ab_account_cases_trial.users;
insert into ab_account_cases_trial.service_cancellation_requests values ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','account','reviewed',null,null),('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','account','reviewed',null,null);

-- Reclamo primero: la baja debe esperar y quedar en revisión.
create function public.ab_account_cases_first() returns text language plpgsql security definer set search_path='' as $$
begin
 perform 1 from ab_account_cases_trial.account_lifecycle where user_id='10000000-0000-4000-8000-000000000001' for update;
 perform pg_catalog.pg_sleep(4);
 insert into ab_account_cases_trial.after_sales_cases(buyer_id,seller_id) values('10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001');
 return 'created';
end; $$;
create function public.ab_account_cases_close_second() returns jsonb language plpgsql security definer set search_path='' as $$
declare v_start timestamptz:=pg_catalog.clock_timestamp();v_result text;
begin
 v_result:=ab_account_cases_trial.deactivate_account_lifecycle('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000005');
 return pg_catalog.jsonb_build_object('result',v_result,'wait_seconds',pg_catalog.round(extract(epoch from pg_catalog.clock_timestamp()-v_start)::numeric,2));
end; $$;

-- Baja primero: el reclamo debe registrarse para revisión, nunca perderse.
create function public.ab_account_cases_close_first() returns text language plpgsql security definer set search_path='' as $$
begin
 perform 1 from ab_account_cases_trial.account_lifecycle where user_id='10000000-0000-4000-8000-000000000003' for update;
 perform pg_catalog.pg_sleep(4);
 return ab_account_cases_trial.deactivate_account_lifecycle('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000005');
end; $$;
create function public.ab_account_cases_second() returns jsonb language plpgsql security definer set search_path='' as $$
declare v_start timestamptz:=pg_catalog.clock_timestamp();v_result text;
begin
 insert into ab_account_cases_trial.after_sales_cases(buyer_id,seller_id) values('10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000003') returning status into v_result;
 return pg_catalog.jsonb_build_object('result',v_result,'wait_seconds',pg_catalog.round(extract(epoch from pg_catalog.clock_timestamp()-v_start)::numeric,2));
end; $$;
revoke all on function public.ab_account_cases_first(),public.ab_account_cases_close_second(),public.ab_account_cases_close_first(),public.ab_account_cases_second() from public,anon,authenticated;
grant execute on function public.ab_account_cases_first(),public.ab_account_cases_close_second(),public.ab_account_cases_close_first(),public.ab_account_cases_second() to service_role;
commit;
select pg_notify('pgrst','reload schema');
select 'Ensayo de baja y reclamos preparado' as resultado;
