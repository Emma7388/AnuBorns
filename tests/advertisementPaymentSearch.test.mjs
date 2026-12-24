// Reconciliación de intentos sin llamadas externas ni pagos reales.
import assert from "node:assert/strict";
import test from "node:test";
import { classifyAdvertisementPayments } from "../src/lib/advertisementPaymentSearch.js";

const reference = "advertisement:record";
const payment = (id, status) => ({ id, status, external_reference: reference });

test("un rechazo permite retomar y la aprobación posterior tiene prioridad", () => {
  assert.equal(classifyAdvertisementPayments({ results: [payment(1, "rejected")] }, reference).mayResume, true);
  const result = classifyAdvertisementPayments({ results: [payment(2, "approved"), payment(1, "rejected")] }, reference);
  assert.equal(result.mayResume, false);
  assert.deepEqual(result.payments.map((item) => item.id), [1, 2]);
});

test("un intento en proceso o un estado desconocido bloquean el reintento", () => {
  for (const status of ["pending", "in_process", "authorized", "unrecognized"]) {
    assert.equal(classifyAdvertisementPayments({ results: [payment(1, status), payment(2, "rejected")] }, reference).mayResume, false);
  }
});

test("una búsqueda incompleta o de otra referencia falla cerrada", () => {
  assert.throws(() => classifyAdvertisementPayments({ results: [payment(1, "rejected")], paging: { total: 2 } }, reference));
  assert.throws(() => classifyAdvertisementPayments({ results: [{ ...payment(1, "rejected"), external_reference: "otra" }] }, reference));
  assert.throws(() => classifyAdvertisementPayments({}, reference));
});
