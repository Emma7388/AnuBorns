-- INSTALACIÓN COORDINADA. Revisar las precondiciones y probar el build antes de ejecutar.
-- No elimina cuentas ni activa ACCOUNT_LIFECYCLE_ENABLED; se revierte entera si falla.
begin;

-- Evitar sobrescribir una instalación parcial o una función ajena.
do $preflight$
declare item text;
begin
  foreach item in array array['after_sales_cases','after_sales_events','after_sales_stock_holds','after_sales_exchange_reservations','after_sales_return_receipts','after_sales_refund_intents','service_cancellation_requests','public_withdrawal_requests','account_lifecycle'] loop
    if to_regclass('public.'||item) is not null then raise exception 'release_object_already_exists: %',item; end if;
  end loop;
  if exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname=any(array['request_after_sale','guard_after_sales_dispatch','resolve_refunded_stock_hold','reserve_after_sales_exchange','release_after_sales_replacement','withdraw_after_sale','escalate_after_sale','admin_review_after_sale','receive_after_sales_exchange','advance_after_sales_exchange','guard_after_sales_payment_transition','begin_after_sales_refund','claim_after_sales_refund','flag_after_sales_refund_review','reconcile_after_sales_refund','request_service_cancellation','account_lifecycle_is_active','reactivate_account_lifecycle','account_closure_readiness','deactivate_account_lifecycle','guard_account_payment_creation','guard_account_after_sales_creation','guard_account_refund_creation'])) then
    raise exception 'release_function_already_exists';
  end if;
  if exists(select 1 from pg_catalog.pg_trigger where not tgisinternal and tgname in ('after_sales_guard_dispatch','after_sales_guard_payment_transition','account_guard_advertisement_payment','account_guard_publication_payment','account_guard_after_sales_creation','account_guard_refund_creation')) then
    raise exception 'release_trigger_already_exists';
  end if;
  if not coalesce((select md5(regexp_replace(prosrc,'[[:space:]]+','','g'))='4843f6ba4a426c1481380d0e97a36ee7' from pg_catalog.pg_proc where oid=to_regprocedure('public.sync_order_stock_reservations()')),false) then
    raise exception 'release_stock_function_changed';
  end if;
end;
$preflight$;

-- Inicio de supabase-after-sales.sql
-- Base del circuito de posventa para revisión local. No ejecutar en producción
-- hasta completar las API, la interfaz, el control de stock y las pruebas.
-- Los únicos clientes de escritura previstos son las API del servidor.


create table if not exists public.after_sales_cases (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  order_item_id bigint not null references public.order_items(id) on delete restrict,
  buyer_id uuid not null references auth.users(id) on delete restrict,
  seller_id uuid not null references auth.users(id) on delete restrict,
  kind text not null check (kind in ('exchange', 'refund')),
  reason text not null check (char_length(reason) between 5 and 1000),
  quantity integer not null check (quantity between 1 and 100),
  status text not null default 'requested' check (status in (
    'requested', 'accepted', 'awaiting_return', 'received', 'exchange_processing',
    'refund_processing', 'completed', 'withdrawn', 'needs_review'
  )),
  replacement_product_id uuid references public.products(id) on delete set null,
  replacement_title text,
  replacement_price numeric(12,2),
  replacement_currency text,
  resume_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Una sola gestión abierta por orden evita tramitar simultáneamente un cambio
-- y una devolución total del mismo pago.
create unique index if not exists after_sales_one_open_case_per_order
  on public.after_sales_cases(order_id)
  where status in ('requested', 'accepted', 'awaiting_return', 'received',
                   'exchange_processing', 'refund_processing', 'needs_review');
create index if not exists after_sales_cases_buyer_idx on public.after_sales_cases(buyer_id, created_at desc);
create index if not exists after_sales_cases_seller_idx on public.after_sales_cases(seller_id, created_at desc);

create table if not exists public.after_sales_events (
  id bigint generated always as identity primary key,
  case_id uuid not null references public.after_sales_cases(id) on delete restrict,
  actor_id uuid references auth.users(id) on delete set null,
  event text not null,
  note text check (note is null or char_length(note) <= 1000),
  created_at timestamptz not null default now()
);

alter table public.after_sales_cases enable row level security;
alter table public.after_sales_events enable row level security;
revoke all on table public.after_sales_cases, public.after_sales_events from public, anon, authenticated;
grant select, insert, update on table public.after_sales_cases to service_role;
grant select, insert on table public.after_sales_events to service_role;
grant usage, select on sequence public.after_sales_events_id_seq to service_role;

-- El servidor autentica al usuario antes de llamar esta RPC. El bloqueo de la
-- orden serializa solicitudes duplicadas y la validación se repite en la base.
create or replace function public.request_after_sale(
  p_actor uuid, p_order uuid, p_item bigint, p_kind text, p_reason text, p_quantity integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
  v_item public.order_items%rowtype;
  v_seller uuid;
  v_case uuid;
  v_used integer;
begin
  if p_actor is null or p_order is null or p_item is null
     or p_kind not in ('exchange', 'refund') or p_kind is null
     or p_reason is null or char_length(btrim(p_reason)) not between 5 and 1000
     or p_quantity is null or p_quantity not between 1 and 100 then
    raise exception using errcode = '22023', message = 'invalid_after_sales_request';
  end if;

  select * into v_order from public.orders where id = p_order for update;
  if not found or v_order.user_id <> p_actor then
    raise exception using errcode = 'P0001', message = 'order_not_available';
  end if;
  if v_order.status <> 'approved' then
    raise exception using errcode = 'P0001', message = 'order_not_eligible';
  end if;

  select * into v_item from public.order_items where id = p_item and order_id = p_order;
  if not found then raise exception using errcode = 'P0001', message = 'item_not_available'; end if;
  v_seller := v_item.seller_user_id;
  if v_seller is null then
    select user_id into v_seller from public.products where id::text = v_item.product_id;
  end if;
  if v_seller is null or v_seller = p_actor then
    raise exception using errcode = 'P0001', message = 'seller_not_available';
  end if;

  if exists (select 1 from public.after_sales_cases where order_id = p_order
    and status in ('requested','accepted','awaiting_return','received',
                   'exchange_processing','refund_processing','needs_review')) then
    raise exception using errcode = 'P0001', message = 'after_sales_case_open';
  end if;
  select coalesce(sum(quantity), 0) into v_used from public.after_sales_cases
    where order_item_id = p_item and kind = 'exchange' and status = 'completed';
  if p_quantity > v_item.qty - v_used then
    raise exception using errcode = 'P0001', message = 'quantity_not_available';
  end if;
  if p_kind = 'refund' and exists (
    select 1 from public.after_sales_cases
    where order_id = p_order and kind = 'exchange' and status = 'completed'
  ) then
    raise exception using errcode = 'P0001', message = 'refund_requires_review';
  end if;

  insert into public.after_sales_cases(order_id,order_item_id,buyer_id,seller_id,kind,reason,quantity)
  values (p_order,p_item,p_actor,v_seller,p_kind,btrim(p_reason),p_quantity)
  returning id into v_case;
  insert into public.after_sales_events(case_id,actor_id,event) values (v_case,p_actor,'requested');
  return v_case;
end;
$$;

revoke all on function public.request_after_sale(uuid,uuid,bigint,text,text,integer)
  from public, anon, authenticated;
grant execute on function public.request_after_sale(uuid,uuid,bigint,text,text,integer) to service_role;

-- Bloquea nuevos despachos mientras exista un reclamo activo. Toma el mismo
-- bloqueo de orden que la creación del caso para evitar carreras entre ambos.
create or replace function public.guard_after_sales_dispatch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.fulfillment_status in ('shipped','ready_for_pickup') then
    perform 1 from public.orders where id = new.order_id for update;
    if exists (select 1 from public.after_sales_cases where order_id = new.order_id
      and status in ('requested','accepted','awaiting_return','received',
                     'exchange_processing','refund_processing','needs_review')) then
      raise exception using errcode = 'P0001', message = 'after_sales_case_open';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_after_sales_dispatch() from public, anon, authenticated;
drop trigger if exists after_sales_guard_dispatch on public.sale_dispatches;
create trigger after_sales_guard_dispatch before insert or update of fulfillment_status on public.sale_dispatches
  for each row execute function public.guard_after_sales_dispatch();

-- Un reembolso de un pago aprobado no demuestra que la unidad ya fue devuelta.
-- Se guarda una sola decisión pendiente por producto y orden; la cantidad no
-- vuelve al catálogo hasta que el vendedor registre la recepción y lo decida.
create table if not exists public.after_sales_stock_holds (
  order_id uuid not null references public.orders(id) on delete restrict,
  product_id text not null,
  seller_id uuid references auth.users(id) on delete restrict,
  quantity integer not null check (quantity between 1 and 100),
  disposition text not null default 'pending' check (disposition in ('pending','restock','do_not_restock')),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (order_id, product_id)
);
alter table public.after_sales_stock_holds enable row level security;
revoke all on table public.after_sales_stock_holds from public, anon, authenticated;
grant select, insert, update on table public.after_sales_stock_holds to service_role;

-- Reemplaza únicamente la función ya usada por el trigger de órdenes. Conserva
-- la liberación habitual de cancelaciones y rechazos; en reembolsos registra
-- las unidades pendientes en lugar de reponerlas automáticamente.
create or replace function public.sync_order_stock_reservations()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  reservation record;
  item record;
  available_stock integer;
  product_status text;
  product_type text;
  expires_at timestamptz;
  v_seller uuid;
begin
  if old.status = any (array['pending','approved','partially_refunded','refund_pending']::text[])
     and new.status <> all (array['pending','approved','partially_refunded','refund_pending']::text[]) then
    for reservation in
      delete from public.product_checkout_reservations where order_id = new.id
      returning product_id, qty
    loop
      if new.status = 'refunded' then
        select oi.seller_user_id into v_seller from public.order_items oi
          where oi.order_id = new.id and btrim(oi.product_id) = reservation.product_id limit 1;
        if v_seller is null then
          select p.user_id into v_seller from public.products p where p.id::text = reservation.product_id;
        end if;
        insert into public.after_sales_stock_holds(order_id,product_id,seller_id,quantity)
          values (new.id,reservation.product_id,v_seller,reservation.qty)
          on conflict (order_id,product_id) do nothing;
      else
        update public.products set stock = least(100, stock + reservation.qty)
          where id::text = reservation.product_id;
      end if;
    end loop;
    if new.status = 'refunded' then
      -- Solo confirma un intento enviado para el mismo pago reembolsado.
      -- Contracargos, pagos distintos e intentos no enviados requieren revisión.
      update public.after_sales_refund_intents set status = 'confirmed', updated_at = now()
        where order_id = new.id and status in ('submitted','needs_review')
          and new.payment_status = 'refunded' and payment_id = new.payment_id;
      update public.after_sales_refund_intents set status = 'needs_review', updated_at = now()
        where order_id = new.id and status <> 'confirmed';
      with changed as (
        update public.after_sales_cases set status = 'completed', updated_at = now()
          where order_id = new.id and kind = 'refund' and status in ('requested','accepted','refund_processing','needs_review')
            and exists (select 1 from public.after_sales_refund_intents i where i.case_id = after_sales_cases.id and i.status = 'confirmed')
          returning id
      ) insert into public.after_sales_events(case_id,actor_id,event)
          select id,null,'refund_confirmed' from changed;
      -- Una devolución externa durante un cambio requiere revisar el reemplazo.
      update public.after_sales_cases set status = 'needs_review', updated_at = now()
        where order_id = new.id and kind = 'exchange' and status in
          ('requested','accepted','awaiting_return','received','exchange_processing');
      update public.after_sales_cases set status = 'needs_review', updated_at = now()
        where order_id = new.id and kind = 'refund' and status in ('requested','accepted','refund_processing')
          and not exists (select 1 from public.after_sales_refund_intents i where i.case_id = after_sales_cases.id and i.status = 'confirmed');
    end if;
  elsif old.status <> all (array['pending','approved','partially_refunded','refund_pending']::text[])
     and new.status = any (array['pending','approved','partially_refunded','refund_pending']::text[]) then
    for item in
      select btrim(product_id) as product_id, greatest(qty, 1) as qty
      from public.order_items where order_id = new.id order by btrim(product_id)
    loop
      if not exists (select 1 from public.product_checkout_reservations
                     where product_id = item.product_id and order_id = new.id) then
        -- Una orden reembolsada con decisiones físicas no se reactiva a ciegas.
        if exists (select 1 from public.after_sales_stock_holds
                   where order_id = new.id and product_id = item.product_id) then
          raise exception using errcode = 'P0001', message = 'refunded_stock_requires_review';
        end if;
        select stock, publication_status, publication_type, publication_expires_at
          into available_stock, product_status, product_type, expires_at
          from public.products where id::text = item.product_id for update;
        if available_stock is null or product_status <> 'active'
           or (product_type = 'monthly' and (expires_at is null or expires_at <= now()))
           or available_stock < item.qty then
          raise exception using errcode = 'P0001', message = 'product_unavailable';
        end if;
        update public.products set stock = stock - item.qty where id::text = item.product_id;
        insert into public.product_checkout_reservations(product_id,order_id,qty)
          values (item.product_id,new.id,item.qty);
      end if;
    end loop;
  end if;
  return new;
end;
$$;
revoke all on function public.sync_order_stock_reservations() from public, anon, authenticated;

-- La migración no debe aparentar éxito si falta el trigger de stock existente.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.orders'::regclass and tgname = 'orders_sync_product_reservations'
      and not tgisinternal and tgenabled in ('O','A')
      and tgfoid = 'public.sync_order_stock_reservations()'::regprocedure) then
    raise exception 'orders_stock_trigger_missing';
  end if;
end;
$$;

-- La resolución toma bloqueos para impedir doble reposición o superar el tope.
create or replace function public.resolve_refunded_stock_hold(
  p_actor uuid, p_order uuid, p_product text, p_decision text, p_received boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_hold public.after_sales_stock_holds%rowtype;
  v_stock integer;
begin
  if p_actor is null or p_order is null or p_product is null
     or p_decision is null or p_decision not in ('restock','do_not_restock')
     or p_received is distinct from true then
    raise exception using errcode = '22023', message = 'invalid_stock_decision';
  end if;
  select * into v_hold from public.after_sales_stock_holds
    where order_id = p_order and product_id = p_product for update;
  if not found or v_hold.seller_id is distinct from p_actor then
    raise exception using errcode = 'P0001', message = 'stock_hold_not_available';
  end if;
  if v_hold.disposition <> 'pending' then
    raise exception using errcode = 'P0001', message = 'stock_already_decided';
  end if;
  if p_decision = 'restock' then
    select stock into v_stock from public.products where id::text = p_product and user_id = p_actor for update;
    if v_stock is null or v_stock + v_hold.quantity > 100 then
      raise exception using errcode = 'P0001', message = 'stock_cannot_be_restored';
    end if;
    update public.products set stock = stock + v_hold.quantity where id::text = p_product and user_id = p_actor;
  end if;
  update public.after_sales_stock_holds
    set disposition = p_decision, decided_at = now(), decided_by = p_actor
    where order_id = p_order and product_id = p_product;
end;
$$;
revoke all on function public.resolve_refunded_stock_hold(uuid,uuid,text,text,boolean)
  from public, anon, authenticated;
grant execute on function public.resolve_refunded_stock_hold(uuid,uuid,text,text,boolean) to service_role;

-- La reserva del reemplazo es independiente del pago y de la compra original.
create table if not exists public.after_sales_exchange_reservations (
  case_id uuid primary key references public.after_sales_cases(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity integer not null check (quantity between 1 and 100),
  created_at timestamptz not null default now()
);
create table if not exists public.after_sales_return_receipts (
  case_id uuid primary key references public.after_sales_cases(id) on delete restrict,
  decision text not null check (decision in ('restock','do_not_restock')),
  quantity integer not null check (quantity between 1 and 100),
  received_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
alter table public.after_sales_exchange_reservations enable row level security;
alter table public.after_sales_return_receipts enable row level security;
revoke all on table public.after_sales_exchange_reservations, public.after_sales_return_receipts from public, anon, authenticated;
grant select, insert, update on table public.after_sales_exchange_reservations to service_role;
grant select, insert on table public.after_sales_return_receipts to service_role;

-- La selección del vendedor reserva una publicación propia disponible. La
-- reserva y el estado se guardan en una transacción; nunca se inicia un cobro.
create or replace function public.reserve_after_sales_exchange(
  p_actor uuid, p_case uuid, p_replacement uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order uuid;
  v_case public.after_sales_cases%rowtype;
  v_product public.products%rowtype;
begin
  select order_id into v_order from public.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from public.orders where id = v_order and status = 'approved' for update;
  if not found then raise exception using errcode = 'P0001', message = 'order_not_eligible'; end if;
  select * into v_case from public.after_sales_cases where id = p_case for update;
  if v_case.seller_id is distinct from p_actor or v_case.kind <> 'exchange' or v_case.status <> 'requested' then
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  select * into v_product from public.products where id = p_replacement and user_id = p_actor for update;
  if not found or v_product.stock < v_case.quantity or v_product.publication_status <> 'active'
     or (v_product.publication_type = 'monthly' and
         (v_product.publication_expires_at is null or v_product.publication_expires_at <= now())) then
    raise exception using errcode = 'P0001', message = 'replacement_not_available';
  end if;
  update public.products set stock = stock - v_case.quantity where id = v_product.id;
  insert into public.after_sales_exchange_reservations(case_id,product_id,quantity)
    values (v_case.id,v_product.id,v_case.quantity);
  update public.after_sales_cases set status = 'awaiting_return', replacement_product_id = v_product.id,
    replacement_title = v_product.title, replacement_price = v_product.price, replacement_currency = v_product.currency, updated_at = now()
    where id = v_case.id;
  insert into public.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,'replacement_reserved');
end;
$$;
revoke all on function public.reserve_after_sales_exchange(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.reserve_after_sales_exchange(uuid,uuid,uuid) to service_role;

-- Antes de recibir el original, el vendedor puede deshacer la selección y
-- liberar la reserva para elegir otra publicación. Nunca supera el tope.
create or replace function public.release_after_sales_replacement(p_actor uuid,p_case uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order uuid;
  v_case public.after_sales_cases%rowtype;
  v_reservation public.after_sales_exchange_reservations%rowtype;
  v_stock integer;
begin
  select order_id into v_order from public.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from public.orders where id = v_order and status = 'approved' for update;
  if not found then raise exception using errcode = 'P0001', message = 'order_not_eligible'; end if;
  select * into v_case from public.after_sales_cases where id = p_case for update;
  if v_case.seller_id is distinct from p_actor or v_case.kind <> 'exchange' or v_case.status <> 'awaiting_return' then
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  select * into v_reservation from public.after_sales_exchange_reservations where case_id = p_case for update;
  if not found then raise exception using errcode = 'P0001', message = 'replacement_reservation_missing'; end if;
  select stock into v_stock from public.products where id = v_reservation.product_id and user_id = p_actor for update;
  if v_stock is null or v_stock + v_reservation.quantity > 100 then
    raise exception using errcode = 'P0001', message = 'stock_cannot_be_restored';
  end if;
  update public.products set stock = stock + v_reservation.quantity where id = v_reservation.product_id;
  delete from public.after_sales_exchange_reservations where case_id = p_case;
  update public.after_sales_cases set status = 'requested', replacement_product_id = null,
    replacement_title = null, replacement_price = null, replacement_currency = null, updated_at = now() where id = p_case;
  insert into public.after_sales_events(case_id,actor_id,event) values (p_case,p_actor,'replacement_released');
end;
$$;
revoke all on function public.release_after_sales_replacement(uuid,uuid) from public, anon, authenticated;
grant execute on function public.release_after_sales_replacement(uuid,uuid) to service_role;

-- El comprador puede retirar una solicitud que aún no fue tomada; después de
-- reservar un reemplazo se necesita coordinar con el vendedor.
create or replace function public.withdraw_after_sale(p_actor uuid,p_case uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_order uuid; v_case public.after_sales_cases%rowtype;
begin
  select order_id into v_order from public.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from public.orders where id = v_order for update;
  select * into v_case from public.after_sales_cases where id = p_case for update;
  if v_case.buyer_id is distinct from p_actor or v_case.status <> 'requested' then
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  update public.after_sales_cases set status = 'withdrawn', updated_at = now() where id = p_case;
  insert into public.after_sales_events(case_id,actor_id,event) values (p_case,p_actor,'withdrawn');
end;
$$;
revoke all on function public.withdraw_after_sale(uuid,uuid) from public, anon, authenticated;
grant execute on function public.withdraw_after_sale(uuid,uuid) to service_role;

-- Cualquiera de las partes puede solicitar mediación sin acceder a otros casos.
create or replace function public.escalate_after_sale(p_actor uuid,p_case uuid,p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_order uuid; v_case public.after_sales_cases%rowtype;
begin
  if p_note is null or char_length(btrim(p_note)) not between 5 and 1000 then
    raise exception using errcode = '22023', message = 'invalid_review_note';
  end if;
  select order_id into v_order from public.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from public.orders where id = v_order for update;
  select * into v_case from public.after_sales_cases where id = p_case for update;
  if p_actor is null or (v_case.buyer_id <> p_actor and v_case.seller_id <> p_actor)
     or v_case.status not in ('requested','accepted','awaiting_return','received','exchange_processing','refund_processing') then
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  update public.after_sales_cases set resume_status = v_case.status, status = 'needs_review', updated_at = now() where id = p_case;
  insert into public.after_sales_events(case_id,actor_id,event,note) values (p_case,p_actor,'review_requested',btrim(p_note));
end;
$$;
revoke all on function public.escalate_after_sale(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.escalate_after_sale(uuid,uuid,text) to service_role;

-- El panel valida el rol administrativo antes de la RPC. La nota queda visible
-- a ambas partes; reanudar nunca efectúa pagos ni mueve stock.
create or replace function public.admin_review_after_sale(p_actor uuid,p_case uuid,p_note text,p_resume boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_order uuid; v_order_status text; v_case public.after_sales_cases%rowtype;
begin
  if p_actor is null or p_note is null or char_length(btrim(p_note)) not between 5 and 1000 or p_resume is null then
    raise exception using errcode = '22023', message = 'invalid_review_note';
  end if;
  select order_id into v_order from public.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  select status into v_order_status from public.orders where id = v_order for update;
  select * into v_case from public.after_sales_cases where id = p_case for update;
  if v_case.status <> 'needs_review' then raise exception using errcode = 'P0001', message = 'case_not_in_review'; end if;
  if p_resume then
    if v_order_status <> 'approved'
       or v_case.resume_status not in ('requested','accepted','awaiting_return','received','exchange_processing','refund_processing')
       or v_case.resume_status is null then
      raise exception using errcode = 'P0001', message = 'case_cannot_resume';
    end if;
    update public.after_sales_cases set status = v_case.resume_status, resume_status = null, updated_at = now() where id = p_case;
  end if;
  insert into public.after_sales_events(case_id,actor_id,event,note)
    values (p_case,p_actor,case when p_resume then 'review_resumed' else 'review_note' end,btrim(p_note));
end;
$$;
revoke all on function public.admin_review_after_sale(uuid,uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.admin_review_after_sale(uuid,uuid,text,boolean) to service_role;

-- Confirma la recepción física una sola vez. Ajusta la reserva de la unidad
-- original para que un reembolso posterior no la vuelva a reponer dos veces.
create or replace function public.receive_after_sales_exchange(
  p_actor uuid, p_case uuid, p_decision text, p_received boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order uuid;
  v_case public.after_sales_cases%rowtype;
  v_item public.order_items%rowtype;
  v_reservation public.product_checkout_reservations%rowtype;
  v_stock integer;
begin
  if p_decision is null or p_decision not in ('restock','do_not_restock') or p_received is distinct from true then
    raise exception using errcode = '22023', message = 'invalid_stock_decision';
  end if;
  select order_id into v_order from public.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from public.orders where id = v_order and status = 'approved' for update;
  if not found then raise exception using errcode = 'P0001', message = 'order_not_eligible'; end if;
  select * into v_case from public.after_sales_cases where id = p_case for update;
  if v_case.seller_id is distinct from p_actor or v_case.kind <> 'exchange' or v_case.status <> 'awaiting_return' then
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  select * into v_item from public.order_items where id = v_case.order_item_id and order_id = v_order;
  select * into v_reservation from public.product_checkout_reservations
    where order_id = v_order and product_id = btrim(v_item.product_id) for update;
  if not found or v_reservation.qty < v_case.quantity then
    raise exception using errcode = 'P0001', message = 'original_reservation_requires_review';
  end if;
  if p_decision = 'restock' then
    select stock into v_stock from public.products where id::text = v_reservation.product_id and user_id = p_actor for update;
    if v_stock is null or v_stock + v_case.quantity > 100 then
      raise exception using errcode = 'P0001', message = 'stock_cannot_be_restored';
    end if;
    update public.products set stock = stock + v_case.quantity where id::text = v_reservation.product_id and user_id = p_actor;
  end if;
  if v_reservation.qty = v_case.quantity then
    delete from public.product_checkout_reservations where order_id = v_order and product_id = v_reservation.product_id;
  else
    update public.product_checkout_reservations set qty = qty - v_case.quantity
      where order_id = v_order and product_id = v_reservation.product_id;
  end if;
  insert into public.after_sales_return_receipts(case_id,decision,quantity,received_by)
    values (v_case.id,p_decision,v_case.quantity,p_actor);
  update public.after_sales_cases set status = 'received', updated_at = now() where id = v_case.id;
  insert into public.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,'return_received');
end;
$$;
revoke all on function public.receive_after_sales_exchange(uuid,uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.receive_after_sales_exchange(uuid,uuid,text,boolean) to service_role;

-- El vendedor informa que el reemplazo está listo y el comprador confirma su
-- recepción. La reserva del reemplazo se elimina solo al cerrar el caso.
create or replace function public.advance_after_sales_exchange(
  p_actor uuid, p_case uuid, p_action text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order uuid;
  v_case public.after_sales_cases%rowtype;
begin
  select order_id into v_order from public.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from public.orders where id = v_order and status = 'approved' for update;
  if not found then raise exception using errcode = 'P0001', message = 'order_not_eligible'; end if;
  select * into v_case from public.after_sales_cases where id = p_case for update;
  if v_case.kind <> 'exchange' then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  if p_action = 'replacement_ready' and v_case.seller_id = p_actor and v_case.status = 'received' then
    update public.after_sales_cases set status = 'exchange_processing', updated_at = now() where id = v_case.id;
  elsif p_action = 'replacement_received' and v_case.buyer_id = p_actor and v_case.status = 'exchange_processing' then
    delete from public.after_sales_exchange_reservations where case_id = v_case.id;
    if not found then raise exception using errcode = 'P0001', message = 'replacement_reservation_missing'; end if;
    update public.after_sales_cases set status = 'completed', updated_at = now() where id = v_case.id;
  else
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  insert into public.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,p_action);
end;
$$;
revoke all on function public.advance_after_sales_exchange(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.advance_after_sales_exchange(uuid,uuid,text) to service_role;

-- Una intención por orden conserva una clave estable aunque la red falle. Las
-- respuestas ambiguas requieren conciliación y nunca generan otro reembolso.
create table if not exists public.after_sales_refund_intents (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete restrict,
  case_id uuid not null references public.after_sales_cases(id) on delete restrict,
  seller_id uuid not null references auth.users(id) on delete restrict,
  payment_id text not null,
  amount numeric(12,2) not null check (amount > 0),
  currency text not null,
  status text not null default 'prepared' check (status in ('prepared','submitted','needs_review','confirmed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.after_sales_refund_intents enable row level security;
revoke all on table public.after_sales_refund_intents from public, anon, authenticated;
grant select, insert, update on table public.after_sales_refund_intents to service_role;

-- Una notificación tardía no debe revertir una devolución ya confirmada ni
-- reactivar un reembolso aún incierto sin conciliación explícita.
create or replace function public.guard_after_sales_payment_transition()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'refunded' and new.status <> 'refunded' and (
    exists (select 1 from public.after_sales_stock_holds where order_id = old.id)
    or exists (select 1 from public.after_sales_refund_intents where order_id = old.id and status = 'confirmed')
  ) then raise exception using errcode = 'P0001', message = 'refunded_order_requires_review'; end if;
  if old.status in ('refund_pending','partially_refunded') and new.status = 'approved'
     and exists (select 1 from public.after_sales_refund_intents where order_id = old.id and status in ('submitted','needs_review')) then
    raise exception using errcode = 'P0001', message = 'refund_pending_requires_review';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_after_sales_payment_transition() from public, anon, authenticated;
drop trigger if exists after_sales_guard_payment_transition on public.orders;
create trigger after_sales_guard_payment_transition before update of status on public.orders
  for each row execute function public.guard_after_sales_payment_transition();

-- La orden bloqueada, sus snapshots y el actor deciden quién puede iniciar la
-- devolución; ni el importe ni la cuenta se aceptan desde el navegador.
create or replace function public.begin_after_sales_refund(
  p_actor uuid, p_order uuid, p_case uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
  v_item public.order_items%rowtype;
  v_case public.after_sales_cases%rowtype;
  v_intent public.after_sales_refund_intents%rowtype;
begin
  select * into v_order from public.orders where id = p_order for update;
  if not found or v_order.status <> 'approved' or nullif(btrim(v_order.payment_id),'') is null
     or v_order.total_amount <= 0 then
    raise exception using errcode = 'P0001', message = 'refund_order_not_eligible';
  end if;
  if not exists (select 1 from public.order_items where order_id = p_order)
     or exists (
       select 1 from public.order_items oi left join public.products p on p.id::text = oi.product_id
       where oi.order_id = p_order and coalesce(oi.seller_user_id,p.user_id) is distinct from p_actor
     ) then
    raise exception using errcode = 'P0001', message = 'refund_seller_not_authorized';
  end if;
  if exists (select 1 from public.after_sales_cases where order_id = p_order and kind = 'exchange' and status = 'completed') then
    raise exception using errcode = 'P0001', message = 'refund_requires_review';
  end if;
  select * into v_intent from public.after_sales_refund_intents where order_id = p_order;
  if found then
    return pg_catalog.jsonb_build_object('intent_id',v_intent.id,'status',v_intent.status);
  end if;
  if p_case is not null then
    select * into v_case from public.after_sales_cases where id = p_case and order_id = p_order for update;
    if not found or v_case.seller_id is distinct from p_actor or v_case.kind <> 'refund'
       or v_case.status not in ('requested','accepted') then
      raise exception using errcode = 'P0001', message = 'refund_case_not_available';
    end if;
  else
    if exists (select 1 from public.after_sales_cases where order_id = p_order
      and status in ('requested','accepted','awaiting_return','received','exchange_processing','refund_processing','needs_review')) then
      raise exception using errcode = 'P0001', message = 'after_sales_case_open';
    end if;
    select * into v_item from public.order_items where order_id = p_order order by id limit 1;
    insert into public.after_sales_cases(order_id,order_item_id,buyer_id,seller_id,kind,reason,quantity)
      values (p_order,v_item.id,v_order.user_id,p_actor,'refund','Reembolso total iniciado por el vendedor',v_item.qty)
      returning * into v_case;
    insert into public.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,'seller_refund_requested');
  end if;
  insert into public.after_sales_refund_intents(order_id,case_id,seller_id,payment_id,amount,currency)
    values (p_order,v_case.id,p_actor,v_order.payment_id,v_order.total_amount,v_order.currency)
    returning * into v_intent;
  update public.after_sales_cases set status = 'accepted', updated_at = now() where id = v_case.id;
  insert into public.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,'refund_prepared');
  return pg_catalog.jsonb_build_object('intent_id',v_intent.id,'status',v_intent.status);
end;
$$;
revoke all on function public.begin_after_sales_refund(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.begin_after_sales_refund(uuid,uuid,uuid) to service_role;

-- Solo un proceso puede reclamar el envío a Mercado Pago. Cualquier resultado
-- incierto queda para conciliación, sin generar una segunda clave de envío.
create or replace function public.claim_after_sales_refund(p_actor uuid,p_intent uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_intent public.after_sales_refund_intents%rowtype;
  v_order public.orders%rowtype;
  v_case public.after_sales_cases%rowtype;
begin
  select * into v_intent from public.after_sales_refund_intents where id = p_intent and seller_id = p_actor;
  if not found then return false; end if;
  select * into v_order from public.orders where id = v_intent.order_id for update;
  select * into v_case from public.after_sales_cases where id = v_intent.case_id for update;
  if v_order.status <> 'approved' or v_order.payment_id is distinct from v_intent.payment_id
     or v_order.total_amount is distinct from v_intent.amount or v_order.currency is distinct from v_intent.currency
     or v_case.seller_id is distinct from p_actor or v_case.status <> 'accepted' then return false; end if;
  update public.after_sales_refund_intents set status = 'submitted', updated_at = now()
    where id = p_intent and seller_id = p_actor and status = 'prepared';
  if not found then return false; end if;
  update public.after_sales_cases set status = 'refund_processing', updated_at = now() where id = v_case.id;
  insert into public.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,'refund_submitted');
  return true;
end;
$$;
revoke all on function public.claim_after_sales_refund(uuid,uuid) from public, anon, authenticated;
grant execute on function public.claim_after_sales_refund(uuid,uuid) to service_role;

-- Las respuestas de red desconocidas no autorizan repetir con otra clave.
create or replace function public.flag_after_sales_refund_review(p_actor uuid,p_intent uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_case uuid;
begin
  update public.after_sales_refund_intents set status = 'needs_review', updated_at = now()
    where id = p_intent and seller_id = p_actor and status = 'submitted' returning case_id into v_case;
  if found then
    update public.after_sales_cases set status = 'needs_review', updated_at = now() where id = v_case and status = 'refund_processing';
    insert into public.after_sales_events(case_id,actor_id,event) values (v_case,p_actor,'refund_needs_review');
  end if;
end;
$$;
revoke all on function public.flag_after_sales_refund_review(uuid,uuid) from public, anon, authenticated;
grant execute on function public.flag_after_sales_refund_review(uuid,uuid) to service_role;

-- El servidor solo llama esta función después de confirmar el reembolso total
-- en Mercado Pago; la actualización acciona el mismo trigger de stock y casos.
create or replace function public.reconcile_after_sales_refund(
  p_actor uuid, p_intent uuid, p_payment_detail text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_intent public.after_sales_refund_intents%rowtype;
  v_order public.orders%rowtype;
begin
  select * into v_intent from public.after_sales_refund_intents where id = p_intent and seller_id = p_actor;
  if not found then raise exception using errcode = 'P0001', message = 'refund_not_available'; end if;
  select * into v_order from public.orders where id = v_intent.order_id for update;
  select * into v_intent from public.after_sales_refund_intents where id = p_intent and seller_id = p_actor for update;
  if v_order.status = 'refunded' and v_intent.status = 'confirmed' then return false; end if;
  if v_intent.status not in ('submitted','needs_review')
     or v_order.status not in ('approved','refund_pending','partially_refunded')
     or v_order.payment_id is distinct from v_intent.payment_id then
    raise exception using errcode = 'P0001', message = 'refund_requires_review';
  end if;
  update public.orders set status = 'refunded', payment_status = 'refunded',
    payment_detail = pg_catalog.left(coalesce(p_payment_detail,''),500)
    where id = v_order.id;
  return true;
end;
$$;
revoke all on function public.reconcile_after_sales_refund(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.reconcile_after_sales_refund(uuid,uuid,text) to service_role;
-- Fin de supabase-after-sales.sql

-- Inicio de supabase-service-cancellation-requests.sql
-- Solicitudes separadas de baja de cuenta o publicidad. No ejecuta bajas ni pagos.

create table if not exists public.service_cancellation_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  kind text not null check (kind in ('account', 'advertising')),
  advertisement_id uuid references public.advertisements(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending', 'reviewed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  check ((kind = 'account' and advertisement_id is null) or (kind = 'advertising' and advertisement_id is not null))
);
create unique index if not exists service_cancellation_one_account_pending
  on public.service_cancellation_requests(user_id) where kind = 'account' and status = 'pending';
create unique index if not exists service_cancellation_one_ad_pending
  on public.service_cancellation_requests(user_id, advertisement_id) where kind = 'advertising' and status = 'pending';
alter table public.service_cancellation_requests enable row level security;
revoke all on public.service_cancellation_requests from public, anon, authenticated;
grant select, update on public.service_cancellation_requests to service_role;

-- La base verifica propiedad y evita solicitudes pendientes duplicadas.
create or replace function public.request_service_cancellation(p_actor uuid, p_kind text, p_advertisement uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_actor is null or p_kind is null or p_kind not in ('account','advertising')
     or (p_kind = 'account' and p_advertisement is not null)
     or (p_kind = 'advertising' and p_advertisement is null) then
    raise exception using errcode = '22023', message = 'invalid_cancellation_request';
  end if;
  if p_kind = 'advertising' then
    perform 1 from public.advertisements where id = p_advertisement and user_id = p_actor for share;
    if not found then raise exception using errcode = 'P0001', message = 'advertisement_not_available'; end if;
  end if;
  insert into public.service_cancellation_requests(user_id,kind,advertisement_id)
    values (p_actor,p_kind,p_advertisement) on conflict do nothing returning id into v_id;
  if v_id is null then
    select id into v_id from public.service_cancellation_requests
      where user_id = p_actor and kind = p_kind and advertisement_id is not distinct from p_advertisement and status = 'pending';
  end if;
  if v_id is null then raise exception using errcode = 'P0001', message = 'cancellation_retry_required'; end if;
  return v_id;
end;
$$;
revoke all on function public.request_service_cancellation(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.request_service_cancellation(uuid,text,uuid) to service_role;
-- Fin de supabase-service-cancellation-requests.sql

-- Inicio de supabase-public-withdrawal.sql
-- Bandeja privada de solicitudes públicas; no realiza pagos ni modifica órdenes.
-- Coordinar su instalación con el despliegue de la aplicación compatible.

create table if not exists public.public_withdrawal_requests (
  id uuid primary key,
  contact_email text not null check (char_length(contact_email) between 3 and 254),
  purchase_reference text not null check (char_length(purchase_reference) between 1 and 160),
  detail text not null default '' check (char_length(detail) <= 1000),
  status text not null default 'new' check (status in ('new', 'reviewed')),
  created_at timestamptz not null default now()
);
-- Una misma bandeja distingue solicitudes de compra y de baja de servicio.
alter table public.public_withdrawal_requests
  add column if not exists request_kind text not null default 'purchase'
  check (request_kind in ('purchase', 'service'));
alter table public.public_withdrawal_requests enable row level security;
revoke all on public.public_withdrawal_requests from public, anon, authenticated;
grant select, insert, update on public.public_withdrawal_requests to service_role;
-- Fin de supabase-public-withdrawal.sql

-- Inicio de supabase-account-lifecycle-foundation.sql
-- Base de baja voluntaria EN PREPARACIÓN. No instalar hasta conectar y probar
-- activación, recuperación, catálogo, pagos y operaciones existentes.
-- No borra usuarios ni programa eliminaciones; las cuentas sin registro siguen activas.

-- Fallar antes de cambiar políticas si el esquema real no coincide con la auditoría.
do $$
declare item record;
begin
  if to_regclass('public.admin_user_controls') is null
     or not exists (select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='banned_until') then
    raise exception 'account_lifecycle_auth_precondition_failed';
  end if;
  for item in select * from (values
    ('public','profiles'),('public','products'),('public','orders'),
    ('public','order_items'),('public','carts'),('public','cart_items'),
    ('public','advertisements'),('public','advertisement_payments'),
    ('public','sale_dispatches'),('public','purchase_status_reads'),('storage','objects')
  ) as expected(schema_name,table_name) loop
    if not exists (
      select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname=item.schema_name and c.relname=item.table_name
        and c.relkind in ('r','p') and c.relrowsecurity
    ) then raise exception 'account_lifecycle_rls_precondition_failed'; end if;
  end loop;
end;
$$;

-- Solo el servidor puede consultar o modificar el estado voluntario completo.
create table public.account_lifecycle (
  user_id uuid primary key references auth.users(id) on delete restrict,
  status text not null check (status in ('active','inactive')),
  disabled_at timestamptz,
  recover_until timestamptz,
  updated_at timestamptz not null default now(),
  check ((status='active' and disabled_at is null and recover_until is null)
      or (status='inactive' and disabled_at is not null and recover_until > disabled_at))
);
alter table public.account_lifecycle enable row level security;
revoke all on public.account_lifecycle from public, anon, authenticated;
grant select, insert, update on public.account_lifecycle to service_role;

-- La política expone exclusivamente un booleano de la cuenta autenticada.
create function public.account_lifecycle_is_active()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and exists (select 1 from auth.users u where u.id=auth.uid() and (u.banned_until is null or u.banned_until <= now()))
    and not exists (select 1 from public.admin_user_controls c where c.user_id=auth.uid() and c.status='suspended')
    and not exists (select 1 from public.account_lifecycle where user_id=auth.uid() and status='inactive');
$$;
revoke all on function public.account_lifecycle_is_active() from public, anon;
grant execute on function public.account_lifecycle_is_active() to authenticated;

-- Solo service_role puede confirmar la recuperación de la cuenta autenticada.
-- El mismo bloqueo coordinado por administración protege frente a suspensiones.
create function public.reactivate_account_lifecycle(p_actor uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare state public.account_lifecycle%rowtype; banned timestamptz;
begin
  if p_actor is null then return 'unavailable'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('anuborns_admin_roles',0));
  select banned_until into banned from auth.users where id=p_actor for update;
  if not found then return 'unavailable'; end if;
  if (banned is not null and banned > now())
     or exists (select 1 from public.admin_user_controls where user_id=p_actor and status='suspended') then
    return 'blocked';
  end if;
  select * into state from public.account_lifecycle where user_id=p_actor for update;
  if not found then return 'unavailable'; end if;
  if state.status='active' then return 'active'; end if;
  if state.status <> 'inactive' or state.recover_until <= now() then return 'expired'; end if;
  update public.account_lifecycle set status='active',disabled_at=null,recover_until=null,updated_at=now() where user_id=p_actor;
  return 'reactivated';
end;
$$;
revoke all on function public.reactivate_account_lifecycle(uuid) from public, anon, authenticated;
grant execute on function public.reactivate_account_lifecycle(uuid) to service_role;

-- Una política restrictiva se combina con las reglas de propiedad existentes;
-- no crea por sí sola permisos de lectura o escritura adicionales.
do $$
declare item record;
begin
  for item in select * from (values
    ('public','profiles'),('public','products'),('public','orders'),
    ('public','order_items'),('public','carts'),('public','cart_items'),
    ('public','advertisements'),('public','advertisement_payments'),
    ('public','sale_dispatches'),('public','purchase_status_reads'),('storage','objects')
  ) as expected(schema_name,table_name) loop
    execute pg_catalog.format(
      'create policy account_lifecycle_active on %I.%I as restrictive for all to authenticated using ((select public.account_lifecycle_is_active())) with check ((select public.account_lifecycle_is_active()))',
      item.schema_name,item.table_name
    );
  end loop;
end;
$$;
-- No reemplazar un catálogo ausente sin revisar su instalación.
do $$ begin
  if not exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='catalog_products' and c.relkind='v') then
    raise exception 'account_lifecycle_catalog_precondition_failed';
  end if;
end $$;

-- El catálogo público no muestra publicaciones de cuentas inactivas.
create or replace view public.catalog_products
with (security_barrier = true, security_invoker = false) as
select
  p.id,
  p.user_id,
  p.title,
  p.description,
  p.price,
  p.currency,
  p.image_url,
  p.location,
  p.delivery_methods,
  p.seller_name,
  p.stock,
  p.publication_type,
  p.publication_status,
  p.publication_expires_at,
  p.created_at,
  c.slug as category_slug,
  c.name as category_name
from public.products as p
left join public.categories as c on c.id = p.category_id
where p.publication_status = 'active'
  and p.stock > 0
  and (p.publication_type = 'permanent' or p.publication_expires_at > now())
  and not exists (select 1 from public.account_lifecycle l where l.user_id=p.user_id and l.status='inactive');
-- Fin de supabase-account-lifecycle-foundation.sql

-- Inicio de supabase-account-closure-readiness.sql
-- Diagnóstico EN PREPARACIÓN. No instala la baja ni modifica datos comerciales.
-- Es informativo: no autoriza una desactivación ni sustituye bloqueos transaccionales.

do $$
declare table_name text;
begin
  foreach table_name in array array['orders','order_items','products','sale_dispatches',
    'advertisements','advertisement_payments','product_publication_payments',
    'after_sales_cases','after_sales_stock_holds','after_sales_refund_intents','admin_users'] loop
    if to_regclass('public.'||table_name) is null then raise exception 'account_readiness_dependency_missing'; end if;
  end loop;
end;
$$;

-- Solo el servidor consulta conteos; no retorna nombres, direcciones ni pagos.
create function public.account_closure_readiness(p_actor uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  if p_actor is null or not exists (select 1 from auth.users where id=p_actor) then
    raise exception 'account_not_available';
  end if;
  with items as (
    select oi.order_id,oi.product_id,coalesce(oi.seller_user_id,p.user_id) as seller_id
    from public.order_items oi left join public.products p on p.id::text=oi.product_id
  ),
  buyer_open as (
    select count(*) as n from public.orders o where o.user_id=p_actor
      and coalesce(o.status,'') not in ('cancelled','canceled','rejected','refunded')
      and (o.status is distinct from 'approved'
        or not exists (select 1 from items i where i.order_id=o.id)
        or exists (select 1 from items i where i.order_id=o.id and (
          i.seller_id is null or not exists (select 1 from public.sale_dispatches d
            where d.order_id=o.id and d.product_id=i.product_id and d.seller_id=i.seller_id
              and d.fulfillment_status='completed'))))
  ),
  seller_open as (
    select count(distinct o.id) as n from public.orders o join items i on i.order_id=o.id
      where i.seller_id=p_actor and coalesce(o.status,'') not in ('cancelled','canceled','rejected','refunded')
        and (o.status is distinct from 'approved' or not exists (select 1 from public.sale_dispatches d
          where d.order_id=o.id and d.product_id=i.product_id and d.seller_id=p_actor
            and d.fulfillment_status='completed'))
  ),
  unknown_sellers as (
    select count(distinct o.id) as n from public.orders o join items i on i.order_id=o.id
      where i.seller_id is null and coalesce(o.status,'') not in ('cancelled','canceled','rejected','refunded')
  )
  select pg_catalog.jsonb_build_object(
    'compras_pendientes',(select n from buyer_open),
    'ventas_pendientes',(select n from seller_open),
    'ventas_sin_vendedor_identificado',(select n from unknown_sellers),
    'reclamos_abiertos',(select count(*) from public.after_sales_cases c
      where (c.buyer_id=p_actor or c.seller_id=p_actor) and coalesce(c.status,'') not in ('completed','withdrawn')),
    'reembolsos_pendientes',(select count(*) from public.after_sales_refund_intents r
      join public.orders o on o.id=r.order_id
      where (r.seller_id=p_actor or o.user_id=p_actor) and coalesce(r.status,'') <> 'confirmed'),
    'stock_por_decidir',(select count(*) from public.after_sales_stock_holds h
      where h.seller_id=p_actor and h.disposition='pending'),
    'pagos_publicidad_pendientes',(select count(*) from public.advertisement_payments p
      where p.user_id=p_actor and p.status='pending'),
    'pagos_publicacion_pendientes',(select count(*) from public.product_publication_payments p
      where p.user_id=p_actor and p.status='pending'),
    'publicidades_vigentes_o_en_revision',(select count(*) from public.advertisements a
      where a.user_id=p_actor and a.archived_at is null and (
        a.status in ('awaiting_payment','paid_pending_material','pending_review')
        or (a.status='approved' and (a.expires_at is null or a.expires_at>now())))),
    'administrador_en_base',exists(select 1 from public.admin_users where user_id=p_actor)
  ) into result;
  return result;
end;
$$;
revoke all on function public.account_closure_readiness(uuid) from public,anon,authenticated;
grant execute on function public.account_closure_readiness(uuid) to service_role;
-- Fin de supabase-account-closure-readiness.sql

-- Inicio de supabase-account-deactivation-candidate.sql
-- CANDIDATO DE PRUEBA. No instalar: faltan coordinación de publicidad,
-- posventa, eventos externos y ensayos con transacciones simultáneas.
-- No borra datos ni programa una eliminación posterior.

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
-- Fin de supabase-account-deactivation-candidate.sql

-- Inicio de supabase-account-payment-guard-candidate.sql
-- CANDIDATO EN PREPARACIÓN: no instalar hasta completar y ensayar la baja.
-- Coordina únicamente la creación de comprobantes nuevos; permite actualizar
-- los existentes para no impedir la conciliación de pagos y reembolsos externos.

do $$
begin
  if to_regclass('public.account_lifecycle') is null
     or to_regclass('public.advertisement_payments') is null
     or to_regclass('public.product_publication_payments') is null then
    raise exception 'account_payment_guard_precondition_failed';
  end if;
end;
$$;

-- La fila de cuenta se toma bajo el mismo bloqueo empleado por la baja.
create function public.guard_account_payment_creation()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
  if new.user_id is null then raise exception 'account_not_available'; end if;
  insert into public.account_lifecycle(user_id,status) values(new.user_id,'active')
    on conflict(user_id) do nothing;
  select status into v_status from public.account_lifecycle where user_id=new.user_id for update;
  if v_status is distinct from 'active' then raise exception 'account_not_available'; end if;
  return new;
end;
$$;
revoke all on function public.guard_account_payment_creation() from public,anon,authenticated;
create trigger account_guard_advertisement_payment before insert on public.advertisement_payments
  for each row execute function public.guard_account_payment_creation();
create trigger account_guard_publication_payment before insert on public.product_publication_payments
  for each row execute function public.guard_account_payment_creation();
-- Fin de supabase-account-payment-guard-candidate.sql

-- Inicio de supabase-account-after-sales-guard-candidate.sql
-- CANDIDATO: no instalar hasta integrar y ensayar el circuito de baja completo.
-- Un reclamo no se rechaza por una cuenta inactiva: pasa a revisión humana.

do $$
begin
  if to_regclass('public.account_lifecycle') is null or to_regclass('public.after_sales_cases') is null
     or to_regclass('public.after_sales_refund_intents') is null then
    raise exception 'account_after_sales_guard_precondition_failed';
  end if;
end;
$$;
create function public.guard_account_after_sales_creation()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.buyer_id is null or new.seller_id is null then raise exception 'account_not_available'; end if;
  -- Orden estable compartido con checkout evita inversiones entre cuentas.
  insert into public.account_lifecycle(user_id,status)
    select actor,'active' from (select new.buyer_id as actor union select new.seller_id) actors
    order by actor on conflict(user_id) do nothing;
  perform lifecycle.user_id from public.account_lifecycle lifecycle
    where lifecycle.user_id in(new.buyer_id,new.seller_id) order by lifecycle.user_id for update;
  if exists(select 1 from public.account_lifecycle lifecycle
    where lifecycle.user_id in(new.buyer_id,new.seller_id) and lifecycle.status <> 'active') then
    -- El administrador interviene; no se reanuda automáticamente un vendedor inactivo.
    new.status := 'needs_review';
    new.resume_status := null;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_account_after_sales_creation() from public,anon,authenticated;
create trigger account_guard_after_sales_creation before insert on public.after_sales_cases
  for each row execute function public.guard_account_after_sales_creation();

-- Impide iniciar un nuevo reembolso desde una cuenta ya desactivada.
-- No restringe actualizar intentos existentes ni recibir eventos externos.
create function public.guard_account_refund_creation()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
  if new.seller_id is null then raise exception 'account_not_available'; end if;
  insert into public.account_lifecycle(user_id,status) values(new.seller_id,'active')
    on conflict(user_id) do nothing;
  select status into v_status from public.account_lifecycle where user_id=new.seller_id for update;
  if v_status is distinct from 'active' then raise exception 'account_not_available'; end if;
  return new;
end;
$$;
revoke all on function public.guard_account_refund_creation() from public,anon,authenticated;
create trigger account_guard_refund_creation before insert on public.after_sales_refund_intents
  for each row execute function public.guard_account_refund_creation();
-- Fin de supabase-account-after-sales-guard-candidate.sql

-- Inicio de supabase-checkout-account-lock.sql
-- EN PREPARACIÓN: no instalar hasta integrar la baja y probar concurrencia real.
-- Comprueba que la función instalada sea exactamente la versión base del proyecto.

do $verify$
begin
  if to_regclass('public.account_lifecycle') is null or not exists (
    select 1 from pg_catalog.pg_proc
    where oid=to_regprocedure('public.create_checkout_order_atomic(uuid,text,numeric,text,text,text,text,text,boolean,numeric,text,text,text,jsonb)')
      and regexp_replace(prosrc,'^\s+|\s+$','','g')=regexp_replace($baseline$declare
  requested_count integer;
  distinct_count integer;
  mismatch_count integer;
  product_total numeric;
  product_currency text;
  product_currencies integer;
  created_order public.orders%rowtype;
  unavailable_ids text[];
begin
  if p_user_id is null or p_status is null or p_status <> all(array['pending','approved']::text[])
     or p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50
     or p_total_amount is null or p_total_amount < 0
     or p_shipping_cost is null or p_shipping_cost < 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;

  begin
    select count(*), count(distinct product_id)
    into requested_count, distinct_count
    from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer);
  exception when others then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end;
  if requested_count <> distinct_count then
    return jsonb_build_object('ok', false, 'code', 'duplicate_products');
  end if;

  -- Bloqueo estable de todas las filas evita sobreventa en checkouts simultaneos.
  perform products.id
  from public.products as products
  join jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
    on requested.product_id = products.id
  order by products.id
  for update of products;

  select array_agg(requested.product_id::text order by requested.product_id)
  into unavailable_ids
  from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
  left join public.products as products on products.id = requested.product_id
  where products.id is null or requested.qty < 1 or requested.qty > 100
     or products.stock < requested.qty
     or products.publication_status <> 'active'
     or (products.publication_type = 'monthly'
         and (products.publication_expires_at is null or products.publication_expires_at <= now()));
  if coalesce(array_length(unavailable_ids, 1), 0) > 0 then
    return jsonb_build_object(
      'ok', false,
      'code', 'product_unavailable',
      'sold_product_ids', to_jsonb(unavailable_ids)
    );
  end if;

  select count(*) into mismatch_count
  from jsonb_to_recordset(p_items) as requested(
    product_id uuid, qty integer, unit_price numeric, currency text, provider_user_id uuid
  )
  join public.products as products on products.id = requested.product_id
  where products.price is distinct from requested.unit_price
     or upper(products.currency) is distinct from upper(requested.currency)
     or products.user_id is distinct from requested.provider_user_id
     or products.user_id = p_user_id;
  if mismatch_count > 0 then
    return jsonb_build_object('ok', false, 'code', 'products_changed');
  end if;

  select
    sum(products.price * requested.qty),
    count(distinct upper(products.currency)),
    min(upper(products.currency))
  into product_total, product_currencies, product_currency
  from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
  join public.products as products on products.id = requested.product_id;
  if product_currencies <> 1 or product_currency is distinct from upper(p_currency)
     or product_total + p_shipping_cost is distinct from p_total_amount then
    return jsonb_build_object('ok', false, 'code', 'products_changed');
  end if;

  insert into public.orders (
    user_id,status,total_amount,currency,shipping_full_name,shipping_address,
    shipping_city,shipping_phone,shipping_requested,shipping_cost,shipping_status,
    payment_status,payment_detail
  ) values (
    p_user_id,p_status,p_total_amount,upper(p_currency),nullif(btrim(p_shipping_full_name),''),
    nullif(btrim(p_shipping_address),''),nullif(btrim(p_shipping_city),''),
    nullif(btrim(p_shipping_phone),''),p_shipping_requested,p_shipping_cost,p_shipping_status,
    nullif(btrim(p_payment_status),''),nullif(btrim(p_payment_detail),'')
  ) returning * into created_order;

  insert into public.order_items (
    order_id,product_id,product_uuid,seller_user_id,name,qty,unit_price,unit,provider,image
  )
  select
    created_order.id,
    products.id::text,
    products.id,
    products.user_id,
    products.title,
    requested.qty,
    products.price,
    null,
    nullif(btrim(products.seller_name),''),
    nullif(btrim(products.image_url),'')
  from rows from (
    jsonb_to_recordset(p_items) as (
      product_id uuid, qty integer, unit_price numeric, currency text, provider_user_id uuid
    )
  ) with ordinality as requested(
    product_id, qty, unit_price, currency, provider_user_id, position
  )
  join public.products as products on products.id = requested.product_id
  order by requested.position;

  return jsonb_build_object('ok', true, 'order', to_jsonb(created_order));
end;$baseline$,'^\s+|\s+$','','g')
  ) then raise exception 'account_checkout_precondition_failed'; end if;
end;
$verify$;

create or replace function public.create_checkout_order_atomic(
  p_user_id uuid, p_status text, p_total_amount numeric, p_currency text,
  p_shipping_full_name text, p_shipping_address text, p_shipping_city text,
  p_shipping_phone text, p_shipping_requested boolean, p_shipping_cost numeric,
  p_shipping_status text, p_payment_status text, p_payment_detail text, p_items jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  requested_count integer;
  distinct_count integer;
  mismatch_count integer;
  product_total numeric;
  product_currency text;
  product_currencies integer;
  created_order public.orders%rowtype;
  unavailable_ids text[];
begin
  if p_user_id is null or p_status is null or p_status <> all(array['pending','approved']::text[])
     or p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50
     or p_total_amount is null or p_total_amount < 0
     or p_shipping_cost is null or p_shipping_cost < 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;

  begin
    select count(*), count(distinct product_id)
    into requested_count, distinct_count
    from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer);
  exception when others then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end;
  if requested_count <> distinct_count then
    return jsonb_build_object('ok', false, 'code', 'duplicate_products');
  end if;

  -- El comprador y los vendedores toman sus filas en el mismo orden que la baja.
  -- Las cuentas sin registro reciben una fila activa sin cambiar cuentas existentes.
  insert into public.account_lifecycle(user_id,status)
    select owners.user_id,'active' from (
      select p_user_id as user_id
      union
      select products.user_id from public.products products
      join jsonb_to_recordset(p_items) as requested(product_id uuid,qty integer)
        on requested.product_id=products.id
      where products.user_id is not null
    ) owners order by owners.user_id on conflict (user_id) do nothing;

  perform lifecycle.user_id from public.account_lifecycle lifecycle
    where lifecycle.user_id in (
      select p_user_id
      union
      select products.user_id from public.products products
      join jsonb_to_recordset(p_items) as requested(product_id uuid,qty integer)
        on requested.product_id=products.id
      where products.user_id is not null
    ) order by lifecycle.user_id for update;

  if exists (select 1 from public.account_lifecycle lifecycle
    where lifecycle.status <> 'active' and lifecycle.user_id in (
      select p_user_id
      union
      select products.user_id from public.products products
      join jsonb_to_recordset(p_items) as requested(product_id uuid,qty integer)
        on requested.product_id=products.id
      where products.user_id is not null
    )) then
    return jsonb_build_object('ok',false,'code','account_unavailable');
  end if;

  -- Bloqueo estable de todas las filas evita sobreventa en checkouts simultaneos.
  perform products.id
  from public.products as products
  join jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
    on requested.product_id = products.id
  order by products.id
  for update of products;

  select array_agg(requested.product_id::text order by requested.product_id)
  into unavailable_ids
  from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
  left join public.products as products on products.id = requested.product_id
  where products.id is null or requested.qty < 1 or requested.qty > 100
     or products.stock < requested.qty
     or products.publication_status <> 'active'
     or (products.publication_type = 'monthly'
         and (products.publication_expires_at is null or products.publication_expires_at <= now()));
  if coalesce(array_length(unavailable_ids, 1), 0) > 0 then
    return jsonb_build_object(
      'ok', false,
      'code', 'product_unavailable',
      'sold_product_ids', to_jsonb(unavailable_ids)
    );
  end if;

  select count(*) into mismatch_count
  from jsonb_to_recordset(p_items) as requested(
    product_id uuid, qty integer, unit_price numeric, currency text, provider_user_id uuid
  )
  join public.products as products on products.id = requested.product_id
  where products.price is distinct from requested.unit_price
     or upper(products.currency) is distinct from upper(requested.currency)
     or products.user_id is distinct from requested.provider_user_id
     or products.user_id = p_user_id;
  if mismatch_count > 0 then
    return jsonb_build_object('ok', false, 'code', 'products_changed');
  end if;

  select
    sum(products.price * requested.qty),
    count(distinct upper(products.currency)),
    min(upper(products.currency))
  into product_total, product_currencies, product_currency
  from jsonb_to_recordset(p_items) as requested(product_id uuid, qty integer)
  join public.products as products on products.id = requested.product_id;
  if product_currencies <> 1 or product_currency is distinct from upper(p_currency)
     or product_total + p_shipping_cost is distinct from p_total_amount then
    return jsonb_build_object('ok', false, 'code', 'products_changed');
  end if;

  insert into public.orders (
    user_id,status,total_amount,currency,shipping_full_name,shipping_address,
    shipping_city,shipping_phone,shipping_requested,shipping_cost,shipping_status,
    payment_status,payment_detail
  ) values (
    p_user_id,p_status,p_total_amount,upper(p_currency),nullif(btrim(p_shipping_full_name),''),
    nullif(btrim(p_shipping_address),''),nullif(btrim(p_shipping_city),''),
    nullif(btrim(p_shipping_phone),''),p_shipping_requested,p_shipping_cost,p_shipping_status,
    nullif(btrim(p_payment_status),''),nullif(btrim(p_payment_detail),'')
  ) returning * into created_order;

  insert into public.order_items (
    order_id,product_id,product_uuid,seller_user_id,name,qty,unit_price,unit,provider,image
  )
  select
    created_order.id,
    products.id::text,
    products.id,
    products.user_id,
    products.title,
    requested.qty,
    products.price,
    null,
    nullif(btrim(products.seller_name),''),
    nullif(btrim(products.image_url),'')
  from rows from (
    jsonb_to_recordset(p_items) as (
      product_id uuid, qty integer, unit_price numeric, currency text, provider_user_id uuid
    )
  ) with ordinality as requested(
    product_id, qty, unit_price, currency, provider_user_id, position
  )
  join public.products as products on products.id = requested.product_id
  order by requested.position;

  return jsonb_build_object('ok', true, 'order', to_jsonb(created_order));
end;
$$;

revoke all on function public.create_checkout_order_atomic(uuid,text,numeric,text,text,text,text,text,boolean,numeric,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.create_checkout_order_atomic(uuid,text,numeric,text,text,text,text,text,boolean,numeric,text,text,text,jsonb) to service_role;
-- Fin de supabase-checkout-account-lock.sql

-- Verificar privilegios y protecciones antes de confirmar cualquier cambio.
do $verify$
begin
  if not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='account_lifecycle' and c.relrowsecurity)
    or has_table_privilege('anon','public.account_lifecycle','SELECT') or has_table_privilege('authenticated','public.account_lifecycle','SELECT')
    or has_table_privilege('anon','public.after_sales_cases','SELECT') or has_table_privilege('authenticated','public.after_sales_cases','SELECT')
    or has_function_privilege('anon','public.deactivate_account_lifecycle(uuid,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.deactivate_account_lifecycle(uuid,uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.deactivate_account_lifecycle(uuid,uuid)','EXECUTE') then
    raise exception 'release_security_verification_failed';
  end if;
  if (select count(*) from pg_catalog.pg_trigger where not tgisinternal and tgenabled in ('O','A') and tgname in ('account_guard_advertisement_payment','account_guard_publication_payment','account_guard_after_sales_creation','account_guard_refund_creation')) <> 4 then
    raise exception 'release_guard_verification_failed';
  end if;
end;
$verify$;
commit;
select pg_notify('pgrst','reload schema');
select 'Instalación coordinada completada; baja aún desactivada' as resultado;
