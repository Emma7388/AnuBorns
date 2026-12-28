-- ENSAYO AISLADO: no realiza pagos ni modifica órdenes o productos comerciales.
-- Crea un esquema ficticio temporalmente, toma como actores dos usuarios existentes
-- sin mostrarlos y termina en ROLLBACK. No prueba concurrencia de dos sesiones.
begin;
create schema ab_after_sales_trial;
revoke all on schema ab_after_sales_trial from public, anon, authenticated;
create table ab_after_sales_trial.products(id uuid primary key,user_id uuid,stock integer,publication_status text,publication_type text,publication_expires_at timestamptz,title text,price numeric(12,2),currency text);
create table ab_after_sales_trial.orders(id uuid primary key,user_id uuid not null,status text,total_amount numeric(12,2),currency text,payment_id text,preference_id text,payment_status text,payment_detail text);
create table ab_after_sales_trial.order_items(id bigint primary key,order_id uuid,product_id text,seller_user_id uuid,qty integer);
create table ab_after_sales_trial.product_checkout_reservations(product_id text,order_id uuid,qty integer,primary key(product_id,order_id));
create table ab_after_sales_trial.sale_dispatches(id bigint generated always as identity primary key,order_id uuid,fulfillment_status text);
create function ab_after_sales_trial.sync_order_stock_reservations() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger orders_sync_product_reservations after update of status on ab_after_sales_trial.orders for each row execute function ab_after_sales_trial.sync_order_stock_reservations();

-- Base del circuito de posventa para revisión local. No ejecutar en producción
-- hasta completar las API, la interfaz, el control de stock y las pruebas.
-- Los únicos clientes de escritura previstos son las API del servidor.


create table if not exists ab_after_sales_trial.after_sales_cases (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references ab_after_sales_trial.orders(id) on delete restrict,
  order_item_id bigint not null references ab_after_sales_trial.order_items(id) on delete restrict,
  buyer_id uuid not null references auth.users(id) on delete restrict,
  seller_id uuid not null references auth.users(id) on delete restrict,
  kind text not null check (kind in ('exchange', 'refund')),
  reason text not null check (char_length(reason) between 5 and 1000),
  quantity integer not null check (quantity between 1 and 100),
  status text not null default 'requested' check (status in (
    'requested', 'accepted', 'awaiting_return', 'received', 'exchange_processing',
    'refund_processing', 'completed', 'withdrawn', 'needs_review'
  )),
  replacement_product_id uuid references ab_after_sales_trial.products(id) on delete set null,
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
  on ab_after_sales_trial.after_sales_cases(order_id)
  where status in ('requested', 'accepted', 'awaiting_return', 'received',
                   'exchange_processing', 'refund_processing', 'needs_review');
create index if not exists after_sales_cases_buyer_idx on ab_after_sales_trial.after_sales_cases(buyer_id, created_at desc);
create index if not exists after_sales_cases_seller_idx on ab_after_sales_trial.after_sales_cases(seller_id, created_at desc);

create table if not exists ab_after_sales_trial.after_sales_events (
  id bigint generated always as identity primary key,
  case_id uuid not null references ab_after_sales_trial.after_sales_cases(id) on delete restrict,
  actor_id uuid references auth.users(id) on delete set null,
  event text not null,
  note text check (note is null or char_length(note) <= 1000),
  created_at timestamptz not null default now()
);

alter table ab_after_sales_trial.after_sales_cases enable row level security;
alter table ab_after_sales_trial.after_sales_events enable row level security;
revoke all on table ab_after_sales_trial.after_sales_cases, ab_after_sales_trial.after_sales_events from public, anon, authenticated;
grant select, insert, update on table ab_after_sales_trial.after_sales_cases to service_role;
grant select, insert on table ab_after_sales_trial.after_sales_events to service_role;
grant usage, select on sequence ab_after_sales_trial.after_sales_events_id_seq to service_role;

-- El servidor autentica al usuario antes de llamar esta RPC. El bloqueo de la
-- orden serializa solicitudes duplicadas y la validación se repite en la base.
create or replace function ab_after_sales_trial.request_after_sale(
  p_actor uuid, p_order uuid, p_item bigint, p_kind text, p_reason text, p_quantity integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_order ab_after_sales_trial.orders%rowtype;
  v_item ab_after_sales_trial.order_items%rowtype;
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

  select * into v_order from ab_after_sales_trial.orders where id = p_order for update;
  if not found or v_order.user_id <> p_actor then
    raise exception using errcode = 'P0001', message = 'order_not_available';
  end if;
  if v_order.status <> 'approved' then
    raise exception using errcode = 'P0001', message = 'order_not_eligible';
  end if;

  select * into v_item from ab_after_sales_trial.order_items where id = p_item and order_id = p_order;
  if not found then raise exception using errcode = 'P0001', message = 'item_not_available'; end if;
  v_seller := v_item.seller_user_id;
  if v_seller is null then
    select user_id into v_seller from ab_after_sales_trial.products where id::text = v_item.product_id;
  end if;
  if v_seller is null or v_seller = p_actor then
    raise exception using errcode = 'P0001', message = 'seller_not_available';
  end if;

  if exists (select 1 from ab_after_sales_trial.after_sales_cases where order_id = p_order
    and status in ('requested','accepted','awaiting_return','received',
                   'exchange_processing','refund_processing','needs_review')) then
    raise exception using errcode = 'P0001', message = 'after_sales_case_open';
  end if;
  select coalesce(sum(quantity), 0) into v_used from ab_after_sales_trial.after_sales_cases
    where order_item_id = p_item and kind = 'exchange' and status = 'completed';
  if p_quantity > v_item.qty - v_used then
    raise exception using errcode = 'P0001', message = 'quantity_not_available';
  end if;
  if p_kind = 'refund' and exists (
    select 1 from ab_after_sales_trial.after_sales_cases
    where order_id = p_order and kind = 'exchange' and status = 'completed'
  ) then
    raise exception using errcode = 'P0001', message = 'refund_requires_review';
  end if;

  insert into ab_after_sales_trial.after_sales_cases(order_id,order_item_id,buyer_id,seller_id,kind,reason,quantity)
  values (p_order,p_item,p_actor,v_seller,p_kind,btrim(p_reason),p_quantity)
  returning id into v_case;
  insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event) values (v_case,p_actor,'requested');
  return v_case;
end;
$$;

revoke all on function ab_after_sales_trial.request_after_sale(uuid,uuid,bigint,text,text,integer)
  from public, anon, authenticated;
grant execute on function ab_after_sales_trial.request_after_sale(uuid,uuid,bigint,text,text,integer) to service_role;

-- Bloquea nuevos despachos mientras exista un reclamo activo. Toma el mismo
-- bloqueo de orden que la creación del caso para evitar carreras entre ambos.
create or replace function ab_after_sales_trial.guard_after_sales_dispatch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.fulfillment_status in ('shipped','ready_for_pickup') then
    perform 1 from ab_after_sales_trial.orders where id = new.order_id for update;
    if exists (select 1 from ab_after_sales_trial.after_sales_cases where order_id = new.order_id
      and status in ('requested','accepted','awaiting_return','received',
                     'exchange_processing','refund_processing','needs_review')) then
      raise exception using errcode = 'P0001', message = 'after_sales_case_open';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function ab_after_sales_trial.guard_after_sales_dispatch() from public, anon, authenticated;
drop trigger if exists after_sales_guard_dispatch on ab_after_sales_trial.sale_dispatches;
create trigger after_sales_guard_dispatch before insert or update of fulfillment_status on ab_after_sales_trial.sale_dispatches
  for each row execute function ab_after_sales_trial.guard_after_sales_dispatch();

-- Un reembolso de un pago aprobado no demuestra que la unidad ya fue devuelta.
-- Se guarda una sola decisión pendiente por producto y orden; la cantidad no
-- vuelve al catálogo hasta que el vendedor registre la recepción y lo decida.
create table if not exists ab_after_sales_trial.after_sales_stock_holds (
  order_id uuid not null references ab_after_sales_trial.orders(id) on delete restrict,
  product_id text not null,
  seller_id uuid references auth.users(id) on delete restrict,
  quantity integer not null check (quantity between 1 and 100),
  disposition text not null default 'pending' check (disposition in ('pending','restock','do_not_restock')),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (order_id, product_id)
);
alter table ab_after_sales_trial.after_sales_stock_holds enable row level security;
revoke all on table ab_after_sales_trial.after_sales_stock_holds from public, anon, authenticated;
grant select, insert, update on table ab_after_sales_trial.after_sales_stock_holds to service_role;

-- Reemplaza únicamente la función ya usada por el trigger de órdenes. Conserva
-- la liberación habitual de cancelaciones y rechazos; en reembolsos registra
-- las unidades pendientes en lugar de reponerlas automáticamente.
create or replace function ab_after_sales_trial.sync_order_stock_reservations()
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
      delete from ab_after_sales_trial.product_checkout_reservations where order_id = new.id
      returning product_id, qty
    loop
      if new.status = 'refunded' then
        select oi.seller_user_id into v_seller from ab_after_sales_trial.order_items oi
          where oi.order_id = new.id and btrim(oi.product_id) = reservation.product_id limit 1;
        if v_seller is null then
          select p.user_id into v_seller from ab_after_sales_trial.products p where p.id::text = reservation.product_id;
        end if;
        insert into ab_after_sales_trial.after_sales_stock_holds(order_id,product_id,seller_id,quantity)
          values (new.id,reservation.product_id,v_seller,reservation.qty)
          on conflict (order_id,product_id) do nothing;
      else
        update ab_after_sales_trial.products set stock = least(100, stock + reservation.qty)
          where id::text = reservation.product_id;
      end if;
    end loop;
    if new.status = 'refunded' then
      -- Solo confirma un intento enviado para el mismo pago reembolsado.
      -- Contracargos, pagos distintos e intentos no enviados requieren revisión.
      update ab_after_sales_trial.after_sales_refund_intents set status = 'confirmed', updated_at = now()
        where order_id = new.id and status in ('submitted','needs_review')
          and new.payment_status = 'refunded' and payment_id = new.payment_id;
      update ab_after_sales_trial.after_sales_refund_intents set status = 'needs_review', updated_at = now()
        where order_id = new.id and status <> 'confirmed';
      with changed as (
        update ab_after_sales_trial.after_sales_cases set status = 'completed', updated_at = now()
          where order_id = new.id and kind = 'refund' and status in ('requested','accepted','refund_processing','needs_review')
            and exists (select 1 from ab_after_sales_trial.after_sales_refund_intents i where i.case_id = after_sales_cases.id and i.status = 'confirmed')
          returning id
      ) insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event)
          select id,null,'refund_confirmed' from changed;
      -- Una devolución externa durante un cambio requiere revisar el reemplazo.
      update ab_after_sales_trial.after_sales_cases set status = 'needs_review', updated_at = now()
        where order_id = new.id and kind = 'exchange' and status in
          ('requested','accepted','awaiting_return','received','exchange_processing');
      update ab_after_sales_trial.after_sales_cases set status = 'needs_review', updated_at = now()
        where order_id = new.id and kind = 'refund' and status in ('requested','accepted','refund_processing')
          and not exists (select 1 from ab_after_sales_trial.after_sales_refund_intents i where i.case_id = after_sales_cases.id and i.status = 'confirmed');
    end if;
  elsif old.status <> all (array['pending','approved','partially_refunded','refund_pending']::text[])
     and new.status = any (array['pending','approved','partially_refunded','refund_pending']::text[]) then
    for item in
      select btrim(product_id) as product_id, greatest(qty, 1) as qty
      from ab_after_sales_trial.order_items where order_id = new.id order by btrim(product_id)
    loop
      if not exists (select 1 from ab_after_sales_trial.product_checkout_reservations
                     where product_id = item.product_id and order_id = new.id) then
        -- Una orden reembolsada con decisiones físicas no se reactiva a ciegas.
        if exists (select 1 from ab_after_sales_trial.after_sales_stock_holds
                   where order_id = new.id and product_id = item.product_id) then
          raise exception using errcode = 'P0001', message = 'refunded_stock_requires_review';
        end if;
        select stock, publication_status, publication_type, publication_expires_at
          into available_stock, product_status, product_type, expires_at
          from ab_after_sales_trial.products where id::text = item.product_id for update;
        if available_stock is null or product_status <> 'active'
           or (product_type = 'monthly' and (expires_at is null or expires_at <= now()))
           or available_stock < item.qty then
          raise exception using errcode = 'P0001', message = 'product_unavailable';
        end if;
        update ab_after_sales_trial.products set stock = stock - item.qty where id::text = item.product_id;
        insert into ab_after_sales_trial.product_checkout_reservations(product_id,order_id,qty)
          values (item.product_id,new.id,item.qty);
      end if;
    end loop;
  end if;
  return new;
end;
$$;
revoke all on function ab_after_sales_trial.sync_order_stock_reservations() from public, anon, authenticated;

-- La migración no debe aparentar éxito si falta el trigger de stock existente.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_trigger
    where tgrelid = 'ab_after_sales_trial.orders'::regclass and tgname = 'orders_sync_product_reservations'
      and not tgisinternal and tgenabled in ('O','A')
      and tgfoid = 'ab_after_sales_trial.sync_order_stock_reservations()'::regprocedure) then
    raise exception 'orders_stock_trigger_missing';
  end if;
end;
$$;

-- La resolución toma bloqueos para impedir doble reposición o superar el tope.
create or replace function ab_after_sales_trial.resolve_refunded_stock_hold(
  p_actor uuid, p_order uuid, p_product text, p_decision text, p_received boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_hold ab_after_sales_trial.after_sales_stock_holds%rowtype;
  v_stock integer;
begin
  if p_actor is null or p_order is null or p_product is null
     or p_decision is null or p_decision not in ('restock','do_not_restock')
     or p_received is distinct from true then
    raise exception using errcode = '22023', message = 'invalid_stock_decision';
  end if;
  select * into v_hold from ab_after_sales_trial.after_sales_stock_holds
    where order_id = p_order and product_id = p_product for update;
  if not found or v_hold.seller_id is distinct from p_actor then
    raise exception using errcode = 'P0001', message = 'stock_hold_not_available';
  end if;
  if v_hold.disposition <> 'pending' then
    raise exception using errcode = 'P0001', message = 'stock_already_decided';
  end if;
  if p_decision = 'restock' then
    select stock into v_stock from ab_after_sales_trial.products where id::text = p_product and user_id = p_actor for update;
    if v_stock is null or v_stock + v_hold.quantity > 100 then
      raise exception using errcode = 'P0001', message = 'stock_cannot_be_restored';
    end if;
    update ab_after_sales_trial.products set stock = stock + v_hold.quantity where id::text = p_product and user_id = p_actor;
  end if;
  update ab_after_sales_trial.after_sales_stock_holds
    set disposition = p_decision, decided_at = now(), decided_by = p_actor
    where order_id = p_order and product_id = p_product;
end;
$$;
revoke all on function ab_after_sales_trial.resolve_refunded_stock_hold(uuid,uuid,text,text,boolean)
  from public, anon, authenticated;
grant execute on function ab_after_sales_trial.resolve_refunded_stock_hold(uuid,uuid,text,text,boolean) to service_role;

-- La reserva del reemplazo es independiente del pago y de la compra original.
create table if not exists ab_after_sales_trial.after_sales_exchange_reservations (
  case_id uuid primary key references ab_after_sales_trial.after_sales_cases(id) on delete restrict,
  product_id uuid not null references ab_after_sales_trial.products(id) on delete restrict,
  quantity integer not null check (quantity between 1 and 100),
  created_at timestamptz not null default now()
);
create table if not exists ab_after_sales_trial.after_sales_return_receipts (
  case_id uuid primary key references ab_after_sales_trial.after_sales_cases(id) on delete restrict,
  decision text not null check (decision in ('restock','do_not_restock')),
  quantity integer not null check (quantity between 1 and 100),
  received_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
alter table ab_after_sales_trial.after_sales_exchange_reservations enable row level security;
alter table ab_after_sales_trial.after_sales_return_receipts enable row level security;
revoke all on table ab_after_sales_trial.after_sales_exchange_reservations, ab_after_sales_trial.after_sales_return_receipts from public, anon, authenticated;
grant select, insert, update on table ab_after_sales_trial.after_sales_exchange_reservations to service_role;
grant select, insert on table ab_after_sales_trial.after_sales_return_receipts to service_role;

-- La selección del vendedor reserva una publicación propia disponible. La
-- reserva y el estado se guardan en una transacción; nunca se inicia un cobro.
create or replace function ab_after_sales_trial.reserve_after_sales_exchange(
  p_actor uuid, p_case uuid, p_replacement uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order uuid;
  v_case ab_after_sales_trial.after_sales_cases%rowtype;
  v_product ab_after_sales_trial.products%rowtype;
begin
  select order_id into v_order from ab_after_sales_trial.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from ab_after_sales_trial.orders where id = v_order and status = 'approved' for update;
  if not found then raise exception using errcode = 'P0001', message = 'order_not_eligible'; end if;
  select * into v_case from ab_after_sales_trial.after_sales_cases where id = p_case for update;
  if v_case.seller_id is distinct from p_actor or v_case.kind <> 'exchange' or v_case.status <> 'requested' then
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  select * into v_product from ab_after_sales_trial.products where id = p_replacement and user_id = p_actor for update;
  if not found or v_product.stock < v_case.quantity or v_product.publication_status <> 'active'
     or (v_product.publication_type = 'monthly' and
         (v_product.publication_expires_at is null or v_product.publication_expires_at <= now())) then
    raise exception using errcode = 'P0001', message = 'replacement_not_available';
  end if;
  update ab_after_sales_trial.products set stock = stock - v_case.quantity where id = v_product.id;
  insert into ab_after_sales_trial.after_sales_exchange_reservations(case_id,product_id,quantity)
    values (v_case.id,v_product.id,v_case.quantity);
  update ab_after_sales_trial.after_sales_cases set status = 'awaiting_return', replacement_product_id = v_product.id,
    replacement_title = v_product.title, replacement_price = v_product.price, replacement_currency = v_product.currency, updated_at = now()
    where id = v_case.id;
  insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,'replacement_reserved');
end;
$$;
revoke all on function ab_after_sales_trial.reserve_after_sales_exchange(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function ab_after_sales_trial.reserve_after_sales_exchange(uuid,uuid,uuid) to service_role;

-- Antes de recibir el original, el vendedor puede deshacer la selección y
-- liberar la reserva para elegir otra publicación. Nunca supera el tope.
create or replace function ab_after_sales_trial.release_after_sales_replacement(p_actor uuid,p_case uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order uuid;
  v_case ab_after_sales_trial.after_sales_cases%rowtype;
  v_reservation ab_after_sales_trial.after_sales_exchange_reservations%rowtype;
  v_stock integer;
begin
  select order_id into v_order from ab_after_sales_trial.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from ab_after_sales_trial.orders where id = v_order and status = 'approved' for update;
  if not found then raise exception using errcode = 'P0001', message = 'order_not_eligible'; end if;
  select * into v_case from ab_after_sales_trial.after_sales_cases where id = p_case for update;
  if v_case.seller_id is distinct from p_actor or v_case.kind <> 'exchange' or v_case.status <> 'awaiting_return' then
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  select * into v_reservation from ab_after_sales_trial.after_sales_exchange_reservations where case_id = p_case for update;
  if not found then raise exception using errcode = 'P0001', message = 'replacement_reservation_missing'; end if;
  select stock into v_stock from ab_after_sales_trial.products where id = v_reservation.product_id and user_id = p_actor for update;
  if v_stock is null or v_stock + v_reservation.quantity > 100 then
    raise exception using errcode = 'P0001', message = 'stock_cannot_be_restored';
  end if;
  update ab_after_sales_trial.products set stock = stock + v_reservation.quantity where id = v_reservation.product_id;
  delete from ab_after_sales_trial.after_sales_exchange_reservations where case_id = p_case;
  update ab_after_sales_trial.after_sales_cases set status = 'requested', replacement_product_id = null,
    replacement_title = null, replacement_price = null, replacement_currency = null, updated_at = now() where id = p_case;
  insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event) values (p_case,p_actor,'replacement_released');
end;
$$;
revoke all on function ab_after_sales_trial.release_after_sales_replacement(uuid,uuid) from public, anon, authenticated;
grant execute on function ab_after_sales_trial.release_after_sales_replacement(uuid,uuid) to service_role;

-- El comprador puede retirar una solicitud que aún no fue tomada; después de
-- reservar un reemplazo se necesita coordinar con el vendedor.
create or replace function ab_after_sales_trial.withdraw_after_sale(p_actor uuid,p_case uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_order uuid; v_case ab_after_sales_trial.after_sales_cases%rowtype;
begin
  select order_id into v_order from ab_after_sales_trial.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from ab_after_sales_trial.orders where id = v_order for update;
  select * into v_case from ab_after_sales_trial.after_sales_cases where id = p_case for update;
  if v_case.buyer_id is distinct from p_actor or v_case.status <> 'requested' then
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  update ab_after_sales_trial.after_sales_cases set status = 'withdrawn', updated_at = now() where id = p_case;
  insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event) values (p_case,p_actor,'withdrawn');
end;
$$;
revoke all on function ab_after_sales_trial.withdraw_after_sale(uuid,uuid) from public, anon, authenticated;
grant execute on function ab_after_sales_trial.withdraw_after_sale(uuid,uuid) to service_role;

-- Cualquiera de las partes puede solicitar mediación sin acceder a otros casos.
create or replace function ab_after_sales_trial.escalate_after_sale(p_actor uuid,p_case uuid,p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_order uuid; v_case ab_after_sales_trial.after_sales_cases%rowtype;
begin
  if p_note is null or char_length(btrim(p_note)) not between 5 and 1000 then
    raise exception using errcode = '22023', message = 'invalid_review_note';
  end if;
  select order_id into v_order from ab_after_sales_trial.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from ab_after_sales_trial.orders where id = v_order for update;
  select * into v_case from ab_after_sales_trial.after_sales_cases where id = p_case for update;
  if p_actor is null or (v_case.buyer_id <> p_actor and v_case.seller_id <> p_actor)
     or v_case.status not in ('requested','accepted','awaiting_return','received','exchange_processing','refund_processing') then
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  update ab_after_sales_trial.after_sales_cases set resume_status = v_case.status, status = 'needs_review', updated_at = now() where id = p_case;
  insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event,note) values (p_case,p_actor,'review_requested',btrim(p_note));
end;
$$;
revoke all on function ab_after_sales_trial.escalate_after_sale(uuid,uuid,text) from public, anon, authenticated;
grant execute on function ab_after_sales_trial.escalate_after_sale(uuid,uuid,text) to service_role;

-- El panel valida el rol administrativo antes de la RPC. La nota queda visible
-- a ambas partes; reanudar nunca efectúa pagos ni mueve stock.
create or replace function ab_after_sales_trial.admin_review_after_sale(p_actor uuid,p_case uuid,p_note text,p_resume boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_order uuid; v_order_status text; v_case ab_after_sales_trial.after_sales_cases%rowtype;
begin
  if p_actor is null or p_note is null or char_length(btrim(p_note)) not between 5 and 1000 or p_resume is null then
    raise exception using errcode = '22023', message = 'invalid_review_note';
  end if;
  select order_id into v_order from ab_after_sales_trial.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  select status into v_order_status from ab_after_sales_trial.orders where id = v_order for update;
  select * into v_case from ab_after_sales_trial.after_sales_cases where id = p_case for update;
  if v_case.status <> 'needs_review' then raise exception using errcode = 'P0001', message = 'case_not_in_review'; end if;
  if p_resume then
    if v_order_status <> 'approved'
       or v_case.resume_status not in ('requested','accepted','awaiting_return','received','exchange_processing','refund_processing')
       or v_case.resume_status is null then
      raise exception using errcode = 'P0001', message = 'case_cannot_resume';
    end if;
    update ab_after_sales_trial.after_sales_cases set status = v_case.resume_status, resume_status = null, updated_at = now() where id = p_case;
  end if;
  insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event,note)
    values (p_case,p_actor,case when p_resume then 'review_resumed' else 'review_note' end,btrim(p_note));
end;
$$;
revoke all on function ab_after_sales_trial.admin_review_after_sale(uuid,uuid,text,boolean) from public, anon, authenticated;
grant execute on function ab_after_sales_trial.admin_review_after_sale(uuid,uuid,text,boolean) to service_role;

-- Confirma la recepción física una sola vez. Ajusta la reserva de la unidad
-- original para que un reembolso posterior no la vuelva a reponer dos veces.
create or replace function ab_after_sales_trial.receive_after_sales_exchange(
  p_actor uuid, p_case uuid, p_decision text, p_received boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order uuid;
  v_case ab_after_sales_trial.after_sales_cases%rowtype;
  v_item ab_after_sales_trial.order_items%rowtype;
  v_reservation ab_after_sales_trial.product_checkout_reservations%rowtype;
  v_stock integer;
begin
  if p_decision is null or p_decision not in ('restock','do_not_restock') or p_received is distinct from true then
    raise exception using errcode = '22023', message = 'invalid_stock_decision';
  end if;
  select order_id into v_order from ab_after_sales_trial.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from ab_after_sales_trial.orders where id = v_order and status = 'approved' for update;
  if not found then raise exception using errcode = 'P0001', message = 'order_not_eligible'; end if;
  select * into v_case from ab_after_sales_trial.after_sales_cases where id = p_case for update;
  if v_case.seller_id is distinct from p_actor or v_case.kind <> 'exchange' or v_case.status <> 'awaiting_return' then
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  select * into v_item from ab_after_sales_trial.order_items where id = v_case.order_item_id and order_id = v_order;
  select * into v_reservation from ab_after_sales_trial.product_checkout_reservations
    where order_id = v_order and product_id = btrim(v_item.product_id) for update;
  if not found or v_reservation.qty < v_case.quantity then
    raise exception using errcode = 'P0001', message = 'original_reservation_requires_review';
  end if;
  if p_decision = 'restock' then
    select stock into v_stock from ab_after_sales_trial.products where id::text = v_reservation.product_id and user_id = p_actor for update;
    if v_stock is null or v_stock + v_case.quantity > 100 then
      raise exception using errcode = 'P0001', message = 'stock_cannot_be_restored';
    end if;
    update ab_after_sales_trial.products set stock = stock + v_case.quantity where id::text = v_reservation.product_id and user_id = p_actor;
  end if;
  if v_reservation.qty = v_case.quantity then
    delete from ab_after_sales_trial.product_checkout_reservations where order_id = v_order and product_id = v_reservation.product_id;
  else
    update ab_after_sales_trial.product_checkout_reservations set qty = qty - v_case.quantity
      where order_id = v_order and product_id = v_reservation.product_id;
  end if;
  insert into ab_after_sales_trial.after_sales_return_receipts(case_id,decision,quantity,received_by)
    values (v_case.id,p_decision,v_case.quantity,p_actor);
  update ab_after_sales_trial.after_sales_cases set status = 'received', updated_at = now() where id = v_case.id;
  insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,'return_received');
end;
$$;
revoke all on function ab_after_sales_trial.receive_after_sales_exchange(uuid,uuid,text,boolean) from public, anon, authenticated;
grant execute on function ab_after_sales_trial.receive_after_sales_exchange(uuid,uuid,text,boolean) to service_role;

-- El vendedor informa que el reemplazo está listo y el comprador confirma su
-- recepción. La reserva del reemplazo se elimina solo al cerrar el caso.
create or replace function ab_after_sales_trial.advance_after_sales_exchange(
  p_actor uuid, p_case uuid, p_action text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order uuid;
  v_case ab_after_sales_trial.after_sales_cases%rowtype;
begin
  select order_id into v_order from ab_after_sales_trial.after_sales_cases where id = p_case;
  if not found then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  perform 1 from ab_after_sales_trial.orders where id = v_order and status = 'approved' for update;
  if not found then raise exception using errcode = 'P0001', message = 'order_not_eligible'; end if;
  select * into v_case from ab_after_sales_trial.after_sales_cases where id = p_case for update;
  if v_case.kind <> 'exchange' then raise exception using errcode = 'P0001', message = 'case_not_available'; end if;
  if p_action = 'replacement_ready' and v_case.seller_id = p_actor and v_case.status = 'received' then
    update ab_after_sales_trial.after_sales_cases set status = 'exchange_processing', updated_at = now() where id = v_case.id;
  elsif p_action = 'replacement_received' and v_case.buyer_id = p_actor and v_case.status = 'exchange_processing' then
    delete from ab_after_sales_trial.after_sales_exchange_reservations where case_id = v_case.id;
    if not found then raise exception using errcode = 'P0001', message = 'replacement_reservation_missing'; end if;
    update ab_after_sales_trial.after_sales_cases set status = 'completed', updated_at = now() where id = v_case.id;
  else
    raise exception using errcode = 'P0001', message = 'case_not_available';
  end if;
  insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,p_action);
end;
$$;
revoke all on function ab_after_sales_trial.advance_after_sales_exchange(uuid,uuid,text) from public, anon, authenticated;
grant execute on function ab_after_sales_trial.advance_after_sales_exchange(uuid,uuid,text) to service_role;

-- Una intención por orden conserva una clave estable aunque la red falle. Las
-- respuestas ambiguas requieren conciliación y nunca generan otro reembolso.
create table if not exists ab_after_sales_trial.after_sales_refund_intents (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references ab_after_sales_trial.orders(id) on delete restrict,
  case_id uuid not null references ab_after_sales_trial.after_sales_cases(id) on delete restrict,
  seller_id uuid not null references auth.users(id) on delete restrict,
  payment_id text not null,
  amount numeric(12,2) not null check (amount > 0),
  currency text not null,
  status text not null default 'prepared' check (status in ('prepared','submitted','needs_review','confirmed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table ab_after_sales_trial.after_sales_refund_intents enable row level security;
revoke all on table ab_after_sales_trial.after_sales_refund_intents from public, anon, authenticated;
grant select, insert, update on table ab_after_sales_trial.after_sales_refund_intents to service_role;

-- Una notificación tardía no debe revertir una devolución ya confirmada ni
-- reactivar un reembolso aún incierto sin conciliación explícita.
create or replace function ab_after_sales_trial.guard_after_sales_payment_transition()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'refunded' and new.status <> 'refunded' and (
    exists (select 1 from ab_after_sales_trial.after_sales_stock_holds where order_id = old.id)
    or exists (select 1 from ab_after_sales_trial.after_sales_refund_intents where order_id = old.id and status = 'confirmed')
  ) then raise exception using errcode = 'P0001', message = 'refunded_order_requires_review'; end if;
  if old.status in ('refund_pending','partially_refunded') and new.status = 'approved'
     and exists (select 1 from ab_after_sales_trial.after_sales_refund_intents where order_id = old.id and status in ('submitted','needs_review')) then
    raise exception using errcode = 'P0001', message = 'refund_pending_requires_review';
  end if;
  return new;
end;
$$;
revoke all on function ab_after_sales_trial.guard_after_sales_payment_transition() from public, anon, authenticated;
drop trigger if exists after_sales_guard_payment_transition on ab_after_sales_trial.orders;
create trigger after_sales_guard_payment_transition before update of status on ab_after_sales_trial.orders
  for each row execute function ab_after_sales_trial.guard_after_sales_payment_transition();

-- La orden bloqueada, sus snapshots y el actor deciden quién puede iniciar la
-- devolución; ni el importe ni la cuenta se aceptan desde el navegador.
create or replace function ab_after_sales_trial.begin_after_sales_refund(
  p_actor uuid, p_order uuid, p_case uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_order ab_after_sales_trial.orders%rowtype;
  v_item ab_after_sales_trial.order_items%rowtype;
  v_case ab_after_sales_trial.after_sales_cases%rowtype;
  v_intent ab_after_sales_trial.after_sales_refund_intents%rowtype;
begin
  select * into v_order from ab_after_sales_trial.orders where id = p_order for update;
  if not found or v_order.status <> 'approved' or nullif(btrim(v_order.payment_id),'') is null
     or v_order.total_amount <= 0 then
    raise exception using errcode = 'P0001', message = 'refund_order_not_eligible';
  end if;
  if not exists (select 1 from ab_after_sales_trial.order_items where order_id = p_order)
     or exists (
       select 1 from ab_after_sales_trial.order_items oi left join ab_after_sales_trial.products p on p.id::text = oi.product_id
       where oi.order_id = p_order and coalesce(oi.seller_user_id,p.user_id) is distinct from p_actor
     ) then
    raise exception using errcode = 'P0001', message = 'refund_seller_not_authorized';
  end if;
  if exists (select 1 from ab_after_sales_trial.after_sales_cases where order_id = p_order and kind = 'exchange' and status = 'completed') then
    raise exception using errcode = 'P0001', message = 'refund_requires_review';
  end if;
  select * into v_intent from ab_after_sales_trial.after_sales_refund_intents where order_id = p_order;
  if found then
    return pg_catalog.jsonb_build_object('intent_id',v_intent.id,'status',v_intent.status);
  end if;
  if p_case is not null then
    select * into v_case from ab_after_sales_trial.after_sales_cases where id = p_case and order_id = p_order for update;
    if not found or v_case.seller_id is distinct from p_actor or v_case.kind <> 'refund'
       or v_case.status not in ('requested','accepted') then
      raise exception using errcode = 'P0001', message = 'refund_case_not_available';
    end if;
  else
    if exists (select 1 from ab_after_sales_trial.after_sales_cases where order_id = p_order
      and status in ('requested','accepted','awaiting_return','received','exchange_processing','refund_processing','needs_review')) then
      raise exception using errcode = 'P0001', message = 'after_sales_case_open';
    end if;
    select * into v_item from ab_after_sales_trial.order_items where order_id = p_order order by id limit 1;
    insert into ab_after_sales_trial.after_sales_cases(order_id,order_item_id,buyer_id,seller_id,kind,reason,quantity)
      values (p_order,v_item.id,v_order.user_id,p_actor,'refund','Reembolso total iniciado por el vendedor',v_item.qty)
      returning * into v_case;
    insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,'seller_refund_requested');
  end if;
  insert into ab_after_sales_trial.after_sales_refund_intents(order_id,case_id,seller_id,payment_id,amount,currency)
    values (p_order,v_case.id,p_actor,v_order.payment_id,v_order.total_amount,v_order.currency)
    returning * into v_intent;
  update ab_after_sales_trial.after_sales_cases set status = 'accepted', updated_at = now() where id = v_case.id;
  insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,'refund_prepared');
  return pg_catalog.jsonb_build_object('intent_id',v_intent.id,'status',v_intent.status);
end;
$$;
revoke all on function ab_after_sales_trial.begin_after_sales_refund(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function ab_after_sales_trial.begin_after_sales_refund(uuid,uuid,uuid) to service_role;

-- Solo un proceso puede reclamar el envío a Mercado Pago. Cualquier resultado
-- incierto queda para conciliación, sin generar una segunda clave de envío.
create or replace function ab_after_sales_trial.claim_after_sales_refund(p_actor uuid,p_intent uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_intent ab_after_sales_trial.after_sales_refund_intents%rowtype;
  v_order ab_after_sales_trial.orders%rowtype;
  v_case ab_after_sales_trial.after_sales_cases%rowtype;
begin
  select * into v_intent from ab_after_sales_trial.after_sales_refund_intents where id = p_intent and seller_id = p_actor;
  if not found then return false; end if;
  select * into v_order from ab_after_sales_trial.orders where id = v_intent.order_id for update;
  select * into v_case from ab_after_sales_trial.after_sales_cases where id = v_intent.case_id for update;
  if v_order.status <> 'approved' or v_order.payment_id is distinct from v_intent.payment_id
     or v_order.total_amount is distinct from v_intent.amount or v_order.currency is distinct from v_intent.currency
     or v_case.seller_id is distinct from p_actor or v_case.status <> 'accepted' then return false; end if;
  update ab_after_sales_trial.after_sales_refund_intents set status = 'submitted', updated_at = now()
    where id = p_intent and seller_id = p_actor and status = 'prepared';
  if not found then return false; end if;
  update ab_after_sales_trial.after_sales_cases set status = 'refund_processing', updated_at = now() where id = v_case.id;
  insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event) values (v_case.id,p_actor,'refund_submitted');
  return true;
end;
$$;
revoke all on function ab_after_sales_trial.claim_after_sales_refund(uuid,uuid) from public, anon, authenticated;
grant execute on function ab_after_sales_trial.claim_after_sales_refund(uuid,uuid) to service_role;

-- Las respuestas de red desconocidas no autorizan repetir con otra clave.
create or replace function ab_after_sales_trial.flag_after_sales_refund_review(p_actor uuid,p_intent uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_case uuid;
begin
  update ab_after_sales_trial.after_sales_refund_intents set status = 'needs_review', updated_at = now()
    where id = p_intent and seller_id = p_actor and status = 'submitted' returning case_id into v_case;
  if found then
    update ab_after_sales_trial.after_sales_cases set status = 'needs_review', updated_at = now() where id = v_case and status = 'refund_processing';
    insert into ab_after_sales_trial.after_sales_events(case_id,actor_id,event) values (v_case,p_actor,'refund_needs_review');
  end if;
end;
$$;
revoke all on function ab_after_sales_trial.flag_after_sales_refund_review(uuid,uuid) from public, anon, authenticated;
grant execute on function ab_after_sales_trial.flag_after_sales_refund_review(uuid,uuid) to service_role;

-- El servidor solo llama esta función después de confirmar el reembolso total
-- en Mercado Pago; la actualización acciona el mismo trigger de stock y casos.
create or replace function ab_after_sales_trial.reconcile_after_sales_refund(
  p_actor uuid, p_intent uuid, p_payment_detail text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_intent ab_after_sales_trial.after_sales_refund_intents%rowtype;
  v_order ab_after_sales_trial.orders%rowtype;
begin
  select * into v_intent from ab_after_sales_trial.after_sales_refund_intents where id = p_intent and seller_id = p_actor;
  if not found then raise exception using errcode = 'P0001', message = 'refund_not_available'; end if;
  select * into v_order from ab_after_sales_trial.orders where id = v_intent.order_id for update;
  select * into v_intent from ab_after_sales_trial.after_sales_refund_intents where id = p_intent and seller_id = p_actor for update;
  if v_order.status = 'refunded' and v_intent.status = 'confirmed' then return false; end if;
  if v_intent.status not in ('submitted','needs_review')
     or v_order.status not in ('approved','refund_pending','partially_refunded')
     or v_order.payment_id is distinct from v_intent.payment_id then
    raise exception using errcode = 'P0001', message = 'refund_requires_review';
  end if;
  update ab_after_sales_trial.orders set status = 'refunded', payment_status = 'refunded',
    payment_detail = pg_catalog.left(coalesce(p_payment_detail,''),500)
    where id = v_order.id;
  return true;
end;
$$;
revoke all on function ab_after_sales_trial.reconcile_after_sales_refund(uuid,uuid,text) from public, anon, authenticated;
grant execute on function ab_after_sales_trial.reconcile_after_sales_refund(uuid,uuid,text) to service_role;



do $$
declare
  v_buyer uuid; v_seller uuid; v_product uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_replacement uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_order uuid := 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
  v_refund_order uuid := 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';
  v_case uuid; v_refund_case uuid; v_intent jsonb; v_again jsonb; v_status text; v_stock integer;
begin
  select id into v_buyer from auth.users order by id limit 1;
  select id into v_seller from auth.users where id <> v_buyer order by id limit 1;
  if v_buyer is null or v_seller is null then raise exception 'Se necesitan dos usuarios existentes para la prueba aislada'; end if;
  insert into ab_after_sales_trial.products values
    (v_product,v_seller,0,'active','permanent',null,'Producto ficticio',500,'ARS'),
    (v_replacement,v_seller,3,'active','permanent',null,'Reemplazo ficticio',500,'ARS');
  insert into ab_after_sales_trial.orders(id,user_id,status,total_amount,currency,payment_id,preference_id) values
    (v_order,v_buyer,'approved',500,'ARS','123456','pref-ficticia'),
    (v_refund_order,v_buyer,'approved',500,'ARS','654321','pref-ficticia');
  insert into ab_after_sales_trial.order_items values
    (1,v_order,v_product::text,v_seller,1),(2,v_refund_order,v_product::text,v_seller,1);
  insert into ab_after_sales_trial.product_checkout_reservations values
    (v_product::text,v_order,1),(v_product::text,v_refund_order,1);
  insert into ab_after_sales_trial.sale_dispatches(order_id,fulfillment_status) values (v_order,'requested');
  v_case := ab_after_sales_trial.request_after_sale(v_buyer,v_order,1,'exchange','Cambio por talle',1);
  begin
    update ab_after_sales_trial.sale_dispatches set fulfillment_status='shipped' where order_id=v_order;
    raise exception 'El despacho no quedó bloqueado';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'after_sales_case_open' then raise; end if;
  end;
  perform ab_after_sales_trial.reserve_after_sales_exchange(v_seller,v_case,v_replacement);
  perform ab_after_sales_trial.release_after_sales_replacement(v_seller,v_case);
  perform ab_after_sales_trial.reserve_after_sales_exchange(v_seller,v_case,v_replacement);
  perform ab_after_sales_trial.receive_after_sales_exchange(v_seller,v_case,'restock',true);
  select stock into v_stock from ab_after_sales_trial.products where id=v_product;
  if v_stock <> 1 then raise exception 'La reposición del cambio no coincide'; end if;
  begin
    perform ab_after_sales_trial.receive_after_sales_exchange(v_seller,v_case,'restock',true);
    raise exception 'Se permitió recibir dos veces';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'case_not_available' then raise; end if;
  end;
  perform ab_after_sales_trial.advance_after_sales_exchange(v_seller,v_case,'replacement_ready');
  perform ab_after_sales_trial.advance_after_sales_exchange(v_buyer,v_case,'replacement_received');
  v_refund_case := ab_after_sales_trial.request_after_sale(v_buyer,v_refund_order,2,'refund','No es lo solicitado',1);
  v_intent := ab_after_sales_trial.begin_after_sales_refund(v_seller,v_refund_order,v_refund_case);
  v_again := ab_after_sales_trial.begin_after_sales_refund(v_seller,v_refund_order,v_refund_case);
  if v_intent->>'intent_id' <> v_again->>'intent_id' then raise exception 'La intención se duplicó'; end if;
  if not ab_after_sales_trial.claim_after_sales_refund(v_seller,(v_intent->>'intent_id')::uuid) then raise exception 'No se reservó el envío'; end if;
  if ab_after_sales_trial.claim_after_sales_refund(v_seller,(v_intent->>'intent_id')::uuid) then raise exception 'Se permitió otro envío'; end if;
  update ab_after_sales_trial.orders set status='refunded', payment_status='refunded' where id=v_refund_order;
  select status into v_status from ab_after_sales_trial.after_sales_cases where id=v_refund_case;
  if v_status <> 'completed' then raise exception 'No se reflejó la devolución confirmada'; end if;
  select stock into v_stock from ab_after_sales_trial.products where id=v_product;
  if v_stock <> 1 then raise exception 'El reembolso repuso stock sin decisión'; end if;
  perform ab_after_sales_trial.resolve_refunded_stock_hold(v_seller,v_refund_order,v_product::text,'restock',true);
  select stock into v_stock from ab_after_sales_trial.products where id=v_product;
  if v_stock <> 2 then raise exception 'La decisión de stock no se aplicó'; end if;
  if has_function_privilege('anon','ab_after_sales_trial.begin_after_sales_refund(uuid,uuid,uuid)','execute')
     or has_function_privilege('authenticated','ab_after_sales_trial.begin_after_sales_refund(uuid,uuid,uuid)','execute')
     or not has_function_privilege('service_role','ab_after_sales_trial.begin_after_sales_refund(uuid,uuid,uuid)','execute') then
    raise exception 'Permisos incorrectos';
  end if;
end;
$$;
-- Acreditaciones externas no deben confirmar un intento distinto o no enviado.
do $$
declare buyer uuid; seller uuid; product uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  ord uuid; i integer; outcome jsonb; intent uuid; st text; case_status text;
begin
  select id into buyer from auth.users order by id limit 1;
  select id into seller from auth.users where id <> buyer order by id limit 1;
  for i in 1..4 loop
    ord := ('50000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid;
    insert into ab_after_sales_trial.orders(id,user_id,status,total_amount,currency,payment_id) values (ord,buyer,'approved',500,'ARS','7654321');
    insert into ab_after_sales_trial.order_items values (100+i,ord,product::text,seller,1);
    outcome := ab_after_sales_trial.begin_after_sales_refund(seller,ord,null);
    intent := (outcome->>'intent_id')::uuid;
    if i <> 1 then
      if not ab_after_sales_trial.claim_after_sales_refund(seller,intent) then raise exception 'No se pudo preparar el ensayo'; end if;
    end if;
    update ab_after_sales_trial.orders set status='refunded',
      payment_status=case when i=2 then 'charged_back' else 'refunded' end,
      payment_id=case when i=3 then 'otro-pago' else '7654321' end where id=ord;
    select status into st from ab_after_sales_trial.after_sales_refund_intents where id=intent;
    select status into case_status from ab_after_sales_trial.after_sales_cases where order_id=ord;
    if i<4 and (st <> 'needs_review' or case_status <> 'needs_review') then raise exception 'Se confirmó indebidamente un reembolso'; end if;
    if i=4 and (st <> 'confirmed' or case_status <> 'completed') then raise exception 'No se confirmó el reembolso correspondiente'; end if;
  end loop;
end $$;
select 'Ensayo aislado correcto; se ejecutará ROLLBACK' as resultado;
rollback;
