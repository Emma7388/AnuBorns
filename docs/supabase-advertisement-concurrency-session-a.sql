-- Sesión A: mantener bloqueada la publicidad ficticia 20 segundos y reservar.
-- Ejecutar sólo después de crear el esquema de ensayo y lanzar la sesión B
-- en otra ventana mientras transcurren esos 20 segundos.
begin;
select id from ab_adv_concurrency_trial.advertisements
where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' for update;
select pg_sleep(20);
select ab_adv_concurrency_trial.begin_advertisement_payment(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
);
commit;
