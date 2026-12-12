// Regresiones de estados de pago, bloqueos de producto y despacho.
import test from "node:test";
import assert from "node:assert/strict";
import {
  getInternalPaymentStatusFromMercadoPago,
  getPaymentStatusLabel,
  getReadablePaymentDetail,
  isProductLockedByOrderStatus,
  isSaleDispatchable,
  mergeMercadoPagoPaymentDetail,
} from "../src/lib/paymentStatus.js";

test("detecta reembolso pendiente desde refunds en procesamiento", () => {
  assert.equal(
    getInternalPaymentStatusFromMercadoPago({
      status: "approved",
      status_detail: "accredited",
      refunds: [{ status: "processing" }],
    }),
    "refund_pending",
  );
});

test("detecta reembolso parcial desde status_detail", () => {
  assert.equal(
    getInternalPaymentStatusFromMercadoPago({
      status: "approved",
      status_detail: "partially_refunded",
    }),
    "partially_refunded",
  );
});

test("detecta reembolso total desde status_detail", () => {
  assert.equal(
    getInternalPaymentStatusFromMercadoPago({
      status: "approved",
      status_detail: "refunded",
    }),
    "refunded",
  );
});

test("pagos pendientes reservan producto pero no despacho", () => {
  assert.equal(isProductLockedByOrderStatus("pending"), true);
  assert.equal(isSaleDispatchable("pending"), false);
  assert.equal(getPaymentStatusLabel("pending"), "Pago pendiente");
});

test("reembolsos pendientes bloquean producto pero no despacho", () => {
  assert.equal(isProductLockedByOrderStatus("refund_pending"), true);
  assert.equal(isSaleDispatchable("refund_pending"), false);
  assert.equal(getPaymentStatusLabel("refund_pending"), "Reembolso pendiente");
});

test("conserva la traza de split al registrar el detalle de Mercado Pago", () => {
  assert.equal(
    mergeMercadoPagoPaymentDetail(
      "mp_preference|marketplace_fee:1|marketplace:omitted|oauth_seller:257559702",
      "accredited",
    ),
    "mp_preference|marketplace_fee:1|marketplace:omitted|oauth_seller:257559702|mp_status_detail:accredited",
  );
});

test("el detalle de compra no expone comisiones al comprador", () => {
  assert.equal(
    getReadablePaymentDetail(
      "mp_preference|marketplace_fee:1|marketplace:omitted|oauth_seller:257559702|mp_status_detail:accredited",
    ),
    "Acreditado",
  );
});

test("guarda y muestra el costo real informado por Mercado Pago", () => {
  const detail = mergeMercadoPagoPaymentDetail(
    "mp_preference|marketplace_fee:18|marketplace:omitted|oauth_seller:257559702",
    "accredited",
    {
      transaction_amount: 500,
      transaction_details: { net_received_amount: 460.5 },
    },
  );

  assert.equal(
    detail,
    "mp_preference|marketplace_fee:18|marketplace:omitted|oauth_seller:257559702|mp_fee:21.5|mp_status_detail:accredited",
  );
  assert.equal(
    getReadablePaymentDetail(detail),
    "Acreditado",
  );
  assert.equal(
    getReadablePaymentDetail(detail, { includeCommissionDetails: true }),
    "Acreditado · Comisión de AnuBorns: $18 · Costo de Mercado Pago: $21,5",
  );
});
