// La política debe coincidir con las dos carpetas creadas por el cliente.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("la política de imágenes de publicidad conserva dueño y profundidad correcta", async () => {
  for (const name of ["supabase-advertisements.sql", "supabase-advertisement-image-path-fix.sql"]) {
    const sql = await readFile(new URL(`../docs/${name}`, import.meta.url), "utf8");
    assert.match(sql, /array_length\(storage\.foldername\(name\),\s*1\)\s*=\s*2/i);
    assert.match(sql, /\(storage\.foldername\(name\)\)\[1\]\s*=\s*auth\.uid\(\)::text/i);
    assert.match(sql, /storage\.extension\(name\)[\s\S]*'jpg'[\s\S]*'jpeg'[\s\S]*'png'[\s\S]*'webp'/i);
  }
  const client = await readFile(new URL("../src/scripts/advertisements.js", import.meta.url), "utf8");
  assert.match(client, /\$\{sessionUser\.id\}\/\$\{advertisementId\}\/\$\{crypto\.randomUUID\(\)\}/);
});
