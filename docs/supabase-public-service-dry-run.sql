-- Ensayo aislado: no modifica datos reales ni instala la migración.
begin;
create schema ab_public_service_trial;
revoke all on schema ab_public_service_trial from public, anon, authenticated;

create table if not exists ab_public_service_trial.public_withdrawal_requests (
  id uuid primary key,
  contact_email text not null check (char_length(contact_email) between 3 and 254),
  purchase_reference text not null check (char_length(purchase_reference) between 1 and 160),
  detail text not null default '' check (char_length(detail) <= 1000),
  status text not null default 'new' check (status in ('new', 'reviewed')),
  created_at timestamptz not null default now()
);
-- Una misma bandeja distingue solicitudes de compra y de baja de servicio.
alter table ab_public_service_trial.public_withdrawal_requests
  add column if not exists request_kind text not null default 'purchase'
  check (request_kind in ('purchase', 'service'));
alter table ab_public_service_trial.public_withdrawal_requests enable row level security;
revoke all on ab_public_service_trial.public_withdrawal_requests from public, anon, authenticated;
grant select, insert, update on ab_public_service_trial.public_withdrawal_requests to service_role;

-- Los registros de prueba son ficticios y se revierten con la transacción.
do $$
declare rejected boolean := false;
begin
  insert into ab_public_service_trial.public_withdrawal_requests(id,contact_email,purchase_reference,request_kind)
    values(gen_random_uuid(),'test@example.invalid','Cuenta','service');
  insert into ab_public_service_trial.public_withdrawal_requests(id,contact_email,purchase_reference)
    values(gen_random_uuid(),'test@example.invalid','Compra ficticia');
  begin
    insert into ab_public_service_trial.public_withdrawal_requests(id,contact_email,purchase_reference,request_kind)
      values(gen_random_uuid(),'test@example.invalid','Cuenta','invalido');
  exception when check_violation then rejected := true;
  end;
  if not rejected then raise exception 'No se rechazó el tipo inválido'; end if;
  if (select count(*) from ab_public_service_trial.public_withdrawal_requests where request_kind in ('purchase','service')) <> 2 then
    raise exception 'No se conservaron ambos tipos de solicitud';
  end if;
  if not (select relrowsecurity from pg_class where oid='ab_public_service_trial.public_withdrawal_requests'::regclass)
     or has_table_privilege('anon','ab_public_service_trial.public_withdrawal_requests','SELECT')
     or has_table_privilege('authenticated','ab_public_service_trial.public_withdrawal_requests','INSERT')
     or not has_table_privilege('service_role','ab_public_service_trial.public_withdrawal_requests','INSERT') then
    raise exception 'Permisos o RLS incorrectos';
  end if;
end;
$$;
select 'Ensayo de solicitud pública correcto; se ejecutará ROLLBACK' as resultado;
rollback;
