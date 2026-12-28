import test from "node:test";
import assert from "node:assert/strict";
import { safePaymentId, validateFullRefundPayment, validateRefundConfirmation } from "../src/lib/afterSalesRefundValidation.js";

const make = () => ({
  order: { id: "order", payment_id: "123456", preference_id: "pref", total_amount: "500.00", currency: "ARS" },
  payment: { id: 123456, external_reference: "order", status: "approved", captured: true, currency_id: "ARS", transaction_amount: 500, transaction_amount_refunded: 0 },
  merchantOrder: { external_reference: "order", preference_id: "pref", total_amount: 500, paid_amount: 500, payments: [{ id: 123456, status: "approved" }] },
});

test("admite un único pago verificado por el importe completo", () => {
  assert.deepEqual(validateFullRefundPayment(make()), { ok: true, paymentId: "123456" });
});
test("no pierde precisión en identificadores de pago", () => {
  assert.equal(safePaymentId(9007199254740992), "");
  assert.equal(safePaymentId("9007199254740992"), "9007199254740992");
});
test("rechaza identidad, moneda, importe o reembolso previo no concordantes", () => {
  const mutations = [
    (v) => { v.payment.external_reference = "another"; },
    (v) => { v.payment.id = 999; },
    (v) => { v.payment.currency_id = "USD"; },
    (v) => { v.payment.transaction_amount = 499; },
    (v) => { v.payment.transaction_amount_refunded = 1; },
    (v) => { delete v.payment.transaction_amount_refunded; },
    (v) => { v.payment.captured = false; },
    (v) => { v.merchantOrder.preference_id = "other"; },
    (v) => { v.merchantOrder.paid_amount = 499; },
  ];
  for (const mutate of mutations) { const v = make(); mutate(v); assert.equal(validateFullRefundPayment(v).ok, false); }
});
test("bloquea dos pagos o un pago adicional pendiente hasta poder conciliarlos", () => {
  for (const status of ["approved", "pending", "in_process"]) {
    const v = make(); v.merchantOrder.payments.push({ id: 222, status });
    assert.equal(validateFullRefundPayment(v).ok, false);
  }
  const v = make(); v.merchantOrder.payments.push({ id: 222, status: "rejected" });
  assert.equal(validateFullRefundPayment(v).ok, true);
});

test("solo confirma una devolución total informada por Mercado Pago", () => {
  const v = make(); v.payment.status = "refunded"; v.payment.transaction_amount_refunded = 500;
  v.merchantOrder.payments[0].status = "refunded";
  assert.equal(validateRefundConfirmation(v), true);
  v.payment.transaction_amount_refunded = 499;
  assert.equal(validateRefundConfirmation(v), false);
  v.payment.transaction_amount_refunded = 500; v.payment.status = "approved";
  assert.equal(validateRefundConfirmation(v), false);
});
