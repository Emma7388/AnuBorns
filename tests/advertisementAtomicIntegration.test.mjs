// Contrato del adaptador: no simula garantías de transacción de PostgreSQL.
import assert from "node:assert/strict";
import test from "node:test";
import { applyAdvertisementPayment } from "../src/lib/advertisementPayments.js";

const event = { id: "123", external_reference: "advertisement:record", transaction_amount: 5000, currency_id: "ARS", status: "approved" };

test("la aplicación envía el pago validado a la RPC transaccional", async () => {
  let called;
  const db = { rpc: async (name, args) => { called = { name, args }; return { data: { ok: true, advertisement_status: "pending_review" }, error: null }; } };
  const result = await applyAdvertisementPayment(db, event);
  assert.equal(called.name, "apply_advertisement_payment");
  assert.equal(called.args.p_record_id, "record");
  assert.equal(called.args.p_amount, 5000);
  assert.equal(result.advertisementStatus, "pending_review");
});

test("la falla de la RPC no se presenta como pago aplicado", async () => {
  const db = { rpc: async () => ({ data: null, error: { message: "failed" } }) };
  const result = await applyAdvertisementPayment(db, event);
  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
});

test("no se envía un pago sin identificador a la base", async () => {
  const db = { rpc: () => { throw new Error("no debe llamarse"); } };
  const result = await applyAdvertisementPayment(db, { ...event, id: null });
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
});
