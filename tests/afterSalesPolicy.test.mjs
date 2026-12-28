import test from "node:test";
import assert from "node:assert/strict";
import { validateAfterSalesRequest, validateAfterSalesNote, validateReturnedStockDecision } from "../src/lib/afterSalesPolicy.js";

const orderId = "11111111-1111-4111-8111-111111111111";
const request = { orderId, itemId: "12", type: "exchange", reason: "  Cambio   de talle  ", quantity: 1 };

test("acepta y normaliza la descripción sin aceptar importe o vendedor del navegador", () => {
  assert.deepEqual(validateAfterSalesRequest({ ...request, amount: 1, sellerId: "otro" }), {
    ok: true, value: { orderId, itemId: "12", type: "exchange", reason: "Cambio de talle", quantity: 1 },
  });
});

test("normaliza mensajes de mediación y limita su longitud", () => {
  assert.equal(validateAfterSalesNote("  no   llegó  ").value, "no llegó");
  assert.equal(validateAfterSalesNote("no").ok, false);
  assert.equal(validateAfterSalesNote("x".repeat(1001)).ok, false);
});

test("rechaza identificadores, tipos, cantidades y motivos inválidos", () => {
  for (const change of [
    { orderId: "incorrecto" }, { itemId: "0" }, { itemId: "1e2" }, { itemId: "9999999999999999999" }, { type: "partial_refund" },
    { quantity: 0 }, { quantity: 101 }, { quantity: 1.5 }, { quantity: "1" },
    { reason: "no" }, { reason: "x".repeat(1001) },
  ]) assert.equal(validateAfterSalesRequest({ ...request, ...change }).ok, false);
});

test("admite el pedido de reembolso y solo una decisión explícita tras recibir el producto", () => {
  assert.equal(validateAfterSalesRequest({ ...request, type: "refund" }).ok, true);
  assert.equal(validateReturnedStockDecision({ decision: "restock", received: false }).ok, false);
  assert.equal(validateReturnedStockDecision({ received: true }).ok, false);
  assert.deepEqual(validateReturnedStockDecision({ decision: "restock", received: true }), { ok: true, value: { decision: "restock" } });
  assert.equal(validateReturnedStockDecision({ decision: "do_not_restock", received: true }).ok, true);
});
