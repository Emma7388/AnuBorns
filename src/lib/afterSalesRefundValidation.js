/* Verifica pagos y órdenes comerciales antes de permitir un reembolso total. */
const clean = (value) => String(value ?? "").trim();

/* Conserva identificadores decimales; rechaza números que JavaScript no puede representar con precisión. */
export function safePaymentId(value) {
  if (typeof value === "number" && (!Number.isSafeInteger(value) || value < 1)) return "";
  const text = clean(value);
  return /^[1-9][0-9]{0,29}$/.test(text) ? text : "";
}

/* Compara importes en centavos y rechaza más de dos decimales. */
function cents(value) {
  const raw = clean(value);
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, decimals = ""] = raw.split(".");
  const result = BigInt(whole) * 100n + BigInt((decimals + "00").slice(0, 2));
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? result : null;
}

/* Los importes presentados al vendedor deben coincidir exactamente con la orden. */
export function sameMoneyValue(first, second) {
  const a = cents(first);
  const b = cents(second);
  return a !== null && b !== null && a === b;
}

/* La primera versión solo ejecuta si se puede verificar un único pago completo. */
export function validateFullRefundPayment({ order, payment, merchantOrder } = {}) {
  const orderId = clean(order?.id);
  const paymentId = safePaymentId(order?.payment_id);
  const providerPaymentId = safePaymentId(payment?.id);
  if (!orderId || !paymentId || providerPaymentId !== paymentId) return { ok: false, reason: "payment_identity" };
  if (clean(payment?.external_reference) !== orderId || clean(merchantOrder?.external_reference) !== orderId) {
    return { ok: false, reason: "external_reference" };
  }
  if (order?.preference_id && clean(merchantOrder?.preference_id) !== clean(order.preference_id)) {
    return { ok: false, reason: "preference" };
  }
  if (clean(payment?.status) !== "approved" || payment?.captured !== true) return { ok: false, reason: "payment_state" };
  if (clean(payment?.currency_id).toUpperCase() !== clean(order?.currency).toUpperCase()) return { ok: false, reason: "currency" };
  const total = cents(order?.total_amount);
  const charged = cents(payment?.transaction_amount);
  const refunded = cents(payment?.transaction_amount_refunded);
  if (total === null || total <= 0n || charged !== total || refunded !== 0n) return { ok: false, reason: "payment_amount" };
  if (!Array.isArray(merchantOrder?.payments) || merchantOrder.payments.length === 0) return { ok: false, reason: "merchant_payments" };
  const active = merchantOrder.payments.filter((entry) => !["rejected", "cancelled"].includes(clean(entry?.status)));
  if (active.length !== 1 || safePaymentId(active[0]?.id) !== paymentId || clean(active[0]?.status) !== "approved") {
    return { ok: false, reason: "multiple_or_unsettled_payments" };
  }
  if (cents(merchantOrder?.total_amount) !== total || cents(merchantOrder?.paid_amount) !== total) {
    return { ok: false, reason: "merchant_amount" };
  }
  return { ok: true, paymentId };
}

/* Un evento solo confirma el pago asociado y un reintegro por el total. */
export function validateRefundPaymentEvidence({ order, payment } = {}) {
  const total = cents(order?.total_amount);
  const expectedId = safePaymentId(order?.payment_id);
  return Boolean(
    total !== null && total > 0n && expectedId && safePaymentId(payment?.id) === expectedId
    && clean(order?.id) && clean(payment?.external_reference) === clean(order.id)
    && clean(order?.currency) && clean(payment?.currency_id).toUpperCase() === clean(order.currency).toUpperCase()
    && clean(payment?.status).toLowerCase() === 'refunded'
    && cents(payment?.transaction_amount) === total
    && cents(payment?.transaction_amount_refunded) === total
  );
}

/* La conciliación solo confirma una devolución total que Mercado Pago ya informó. */
export function validateRefundConfirmation({ order, payment, merchantOrder } = {}) {
  const orderId = clean(order?.id);
  const paymentId = safePaymentId(order?.payment_id);
  if (!orderId || !paymentId || safePaymentId(payment?.id) !== paymentId) return false;
  if (clean(payment?.external_reference) !== orderId || clean(merchantOrder?.external_reference) !== orderId) return false;
  if (order?.preference_id && clean(merchantOrder?.preference_id) !== clean(order.preference_id)) return false;
  if (clean(payment?.currency_id).toUpperCase() !== clean(order?.currency).toUpperCase()) return false;
  const total = cents(order?.total_amount);
  if (total === null || total <= 0n || cents(payment?.transaction_amount) !== total || cents(payment?.transaction_amount_refunded) !== total) return false;
  if (clean(payment?.status) !== "refunded") return false;
  if (!Array.isArray(merchantOrder?.payments)) return false;
  const relevant = merchantOrder.payments.filter((entry) => !["rejected", "cancelled"].includes(clean(entry?.status)));
  return relevant.length === 1 && safePaymentId(relevant[0]?.id) === paymentId && cents(merchantOrder?.total_amount) === total;
}
