// Una compra puede incluir cambios parciales o varias unidades.
import test from "node:test";
import assert from "node:assert/strict";
import { summarizeAdminExchange } from "../src/lib/adminExchangeSummary.js";

test("solo suma cambios finalizados y limita las cantidades por artículo", () => {
  const items = [{ order_id: "a", id: 1, qty: 2 }, { order_id: "a", id: 2, qty: 1 }];
  const cases = [
    { order_id: "a", order_item_id: 1, quantity: 1, kind: "exchange", status: "completed" },
    { order_id: "a", order_item_id: 1, quantity: 9, kind: "exchange", status: "requested" },
    { order_id: "a", order_item_id: 2, quantity: 1, kind: "refund", status: "completed" },
    { order_id: "b", order_item_id: 1, quantity: 1, kind: "exchange", status: "completed" },
  ];
  assert.deepEqual(summarizeAdminExchange(items, cases), { total: 3, exchanged: 1 });
  cases.push({ order_id: "a", order_item_id: 1, quantity: 9, kind: "exchange", status: "completed" });
  assert.deepEqual(summarizeAdminExchange(items, cases), { total: 3, exchanged: 2 });
});
