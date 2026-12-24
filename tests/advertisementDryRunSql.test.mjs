// Evita que el ensayo incluya un COMMIT que vuelva permanentes sus cambios.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("el ensayo SQL conserva la migración y termina con rollback", async () => {
  const [dryRun, migration] = await Promise.all([
    readFile(new URL("../docs/supabase-advertisement-payment-dry-run.sql", import.meta.url), "utf8"),
    readFile(new URL("../docs/supabase-advertisement-payment-atomic.sql", import.meta.url), "utf8"),
  ]);
  const executable = dryRun.replace(/--.*$/gm, "");
  assert.doesNotMatch(executable, /^\s*commit\s*;/im);
  assert.match(executable, /^\s*rollback\s*;\s*$/im);
  const functions = migration.slice(migration.indexOf("alter table"), migration.indexOf("\ncommit;"));
  assert.ok(dryRun.includes(functions));
});
