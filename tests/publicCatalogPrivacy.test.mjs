// El catálogo público no puede volver a filtrar contacto o dirección de retiro.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("la migración deja una vista pública limitada y bloquea la tabla completa para anon", async () => {
  const sql = await read("docs/supabase-public-catalog-security.sql");
  assert.match(sql, /create or replace view public\.catalog_products/i);
  assert.match(sql, /revoke all on table public\.products from anon/i);
  assert.match(sql, /create policy products_select_own/i);
  assert.match(sql, /pickup_address: ambos sólo viajan en los comprobantes privados/i);
});

test("las páginas públicas consumen el catálogo limitado y no renderizan datos de contacto", async () => {
  const paths = [
    "src/pages/comprar/productos/[categoria].astro",
    "src/pages/producto/[id].astro",
    "src/pages/proveedor-publico/[userId].astro",
  ];
  for (const path of paths) {
    const source = await read(path);
    assert.match(source, /catalog_products/);
    assert.doesNotMatch(source, /select=[^`]*contact|select=[^`]*pickup_address/);
    assert.doesNotMatch(source, /mailto:|wa\.me\//);
  }
});
