-- Diagnóstico EN PREPARACIÓN. No instala la baja ni modifica datos comerciales.
-- Es informativo: no autoriza una desactivación ni sustituye bloqueos transaccionales.
begin;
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
commit;
