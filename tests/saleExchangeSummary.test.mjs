import test from "node:test";
import assert from "node:assert/strict";
import { summarizeExchanges } from "../src/lib/saleExchangeSummary.js";

test("cuenta solo las unidades cambiadas de cada venta y artículo", () => {
  const items = [
    { id: 1, order_id: "a", product_id: "p", qty: 2 },
    { id: 2, order_id: "a", product_id: "p", qty: 1 },
    { id: 3, order_id: "b", product_id: "p", qty: 1 },
  ];
  const cases = [
    { order_id: "a", order_item_id: 1, quantity: 1 },
    { order_id: "a", order_item_id: 2, quantity: 5 },
    { order_id: "b", order_item_id: 1, quantity: 1 },
  ];
  const summary = summarizeExchanges(items, cases);
  assert.deepEqual(summary.get("a:p"), { total: 3, exchanged: 2 });
  assert.deepEqual(summary.get("b:p"), { total: 1, exchanged: 0 });
});
