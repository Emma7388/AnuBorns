// Comprueba filtros y límites sin acceder a Supabase ni efectuar revisiones.
import test from "node:test";
import assert from "node:assert/strict";
import { parseAdvertisingPage, applyAdvertisingPage } from "../src/lib/adminAdvertisingPagination.js";

const params = (value) => new URLSearchParams(value);
const queryRecorder = () => {
  const calls = [];
  const query = {};
  for (const name of ["or", "eq", "is", "not", "gte", "lte", "ilike", "order", "range"]) {
    query[name] = (...args) => { calls.push([name, ...args]); return query; };
  }
  return { query, calls };
};
test("valida la página y acepta únicamente estados conocidos", () => {
  assert.deepEqual(parseAdvertisingPage(params("")), { page: 1, status: "all", search: "" });
  for (const value of ["0", "-1", "1.5", "100000", "abc"]) assert.equal(parseAdvertisingPage(params({ page: value })), null);
  assert.equal(parseAdvertisingPage(params({ status: "approved,status.eq.pending" })), null);
  assert.equal(parseAdvertisingPage(params({ search: "a%" })), null);
});
test("filtra publicidades vigentes y pagina con orden estable", () => {
  const { query, calls } = queryRecorder();
  applyAdvertisingPage(query, { page: 2, status: "approved" }, true, "2027-01-01T00:00:00.000Z");
  assert.deepEqual(calls, [
    ["eq", "status", "approved"], ["or", "expires_at.is.null,expires_at.gt.2027-01-01T00:00:00.000Z"],
    ["is", "archived_at", null], ["order", "created_at", { ascending: false }],
    ["order", "id", { ascending: false }], ["range", 10, 20],
  ]);
});
test("vencidas incluye las que vencieron luego de ser aprobadas", () => {
  const { query, calls } = queryRecorder();
  applyAdvertisingPage(query, { page: 1, status: "expired" }, false, "2027-01-01T00:00:00.000Z");
  assert.equal(calls[0][1], "status.eq.expired,and(status.eq.approved,expires_at.lte.2027-01-01T00:00:00.000Z)");
  assert.deepEqual(calls.at(-1), ["range", 0, 10]);
});
test("retiradas se consulta por archivo y no por estado de pago", () => {
  const { query, calls } = queryRecorder();
  applyAdvertisingPage(query, { page: 1, status: "retired" }, true, "2027-01-01T00:00:00.000Z");
  assert.deepEqual(calls[0], ["not", "archived_at", "is", null]);
});
test("busca nombres y códigos cortos en el servidor", () => {
  const first = queryRecorder();
  applyAdvertisingPage(first.query, { page: 1, status: "all", search: "Nirvana" }, true, "2027-01-01T00:00:00.000Z");
  assert.deepEqual(first.calls[0], ["ilike", "brand_name", "%Nirvana%"]);
  const second = queryRecorder();
  applyAdvertisingPage(second.query, { page: 1, status: "all", search: "a1b2c3d4" }, true, "2027-01-01T00:00:00.000Z");
  assert.deepEqual(second.calls[0], ["gte", "id", "a1b2c3d4-0000-0000-0000-000000000000"]);
  assert.deepEqual(second.calls[1], ["lte", "id", "a1b2c3d4-ffff-ffff-ffff-ffffffffffff"]);
});
