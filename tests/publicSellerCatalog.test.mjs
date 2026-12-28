import test from "node:test";
import assert from "node:assert/strict";
import { fetchSellerCatalogProducts } from "../src/lib/publicSellerCatalog.js";

/* Simula las consultas sin conectar con Supabase ni usar datos reales. */
function clientWith(results) {
  const queries = [];
  const client = { from(table) {
    const query = { table };
    queries.push(query);
    return { select(fields) { query.fields = fields; return this; },
      eq(column, value) { query.filter = [column, value]; return this; },
      order(column, options) { query.order = [column, options]; return Promise.resolve(results[queries.length - 1]); } };
  } };
  return { client, queries };
}

test("incluye la categoría y conserva el filtro del vendedor", async () => {
  const expected = { data: [{ id: "p1", categories: { slug: "hogar", name: "Hogar" } }], error: null };
  const { client, queries } = clientWith([expected]);
  assert.equal(await fetchSellerCatalogProducts(client, "seller", "id,title"), expected);
  assert.equal(queries.length, 1);
  assert.equal(queries[0].fields, "id,title,categories(name,slug)");
  assert.deepEqual(queries[0].filter, ["user_id", "seller"]);
});

test("conserva el catálogo si la relación de categorías falla", async () => {
  const fallback = { data: [{ id: "p1" }], error: null };
  const { client, queries } = clientWith([{ data: null, error: { code: "missing_relation" } }, fallback]);
  assert.equal(await fetchSellerCatalogProducts(client, "seller", "id,title"), fallback);
  assert.deepEqual(queries.map(q => q.fields), ["id,title,categories(name,slug)", "id,title"]);
  assert.deepEqual(queries[1].filter, ["user_id", "seller"]);
});

test("propaga el error si ambas consultas fallan", async () => {
  const fallback = { data: null, error: { code: "unavailable" } };
  const { client } = clientWith([{ data: null, error: { code: "missing_relation" } }, fallback]);
  assert.equal(await fetchSellerCatalogProducts(client, "seller", "id,title"), fallback);
});
