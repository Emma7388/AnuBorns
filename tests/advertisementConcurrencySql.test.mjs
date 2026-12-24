// La prueba aislada debe ejecutar la misma reserva que la migración propuesta.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("el ensayo de concurrencia reproduce la función de reserva", async () => {
  const [migration, setup] = await Promise.all([
    readFile(new URL("../docs/supabase-advertisement-payment-atomic.sql", import.meta.url), "utf8"),
    readFile(new URL("../docs/supabase-advertisement-concurrency-setup.sql", import.meta.url), "utf8"),
  ]);
  const start = migration.indexOf("create or replace function public.begin_advertisement_payment(");
  const end = migration.indexOf("\n$$;", start) + 4;
  assert.ok(start >= 0 && end > start);
  const isolatedFunction = migration.slice(start, end)
    .replaceAll("public.begin_advertisement_payment", "ab_adv_concurrency_trial.begin_advertisement_payment")
    .replaceAll("public.advertisement_payments", "ab_adv_concurrency_trial.advertisement_payments")
    .replaceAll("public.advertisements", "ab_adv_concurrency_trial.advertisements");
  assert.ok(setup.includes(isolatedFunction));
  assert.match(setup, /revoke all on schema ab_adv_concurrency_trial from public, anon, authenticated/i);
  assert.doesNotMatch(setup.replace(/--.*$/gm, ""), /drop\s+schema/i);
});

// Los accesos de prueba sólo pueden operar sobre la fixture aislada y service_role.
test("las RPC temporales de ensayo no quedan habilitadas al navegador", async () => {
  const sql = await readFile(new URL("../docs/supabase-advertisement-concurrency-rpc-setup.sql", import.meta.url), "utf8");
  for (const name of ["ab_adv_trial_hold_and_reserve", "ab_adv_trial_competing_reservation"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${name}\\(\\) from public, anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant execute on function public\\.${name}\\(\\) to service_role`, "i"));
  }
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /create\s+or\s+replace\s+function/i);
});
