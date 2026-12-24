/* Cobro y ciclo de vigencia de Nuestras firmas, independiente de productos. */
export const ADVERTISEMENT_MONTHLY_PRICE = 5000;
export const ADVERTISEMENT_DURATION_DAYS = 30;
export const ADVERTISEMENT_REFERENCE_PREFIX = "advertisement:";

// La referencia identifica el comprobante interno; no es un dato de autorización.
export const getAdvertisementPaymentIdFromReference = (value) => {
  const reference = String(value ?? "").trim();
  return reference.startsWith(ADVERTISEMENT_REFERENCE_PREFIX)
    ? reference.slice(ADVERTISEMENT_REFERENCE_PREFIX.length).trim()
    : "";
};

// La RPC valida monto, moneda y ciclo bajo bloqueo y guarda ambas filas juntas.
export const applyAdvertisementPayment = async (supabaseAdmin, paymentData) => {
  const recordId = getAdvertisementPaymentIdFromReference(paymentData?.external_reference);
  if (!recordId) return { handled: false };
  const amount = Number(paymentData?.transaction_amount);
  const paymentId = String(paymentData?.id ?? "").trim();
  const status = String(paymentData?.status ?? "").trim().toLowerCase();
  if (!paymentId || !Number.isFinite(amount) || !status) {
    return { handled: true, ok: false, status: 400, error: "Datos de pago incompletos." };
  }
  const { data, error } = await supabaseAdmin.rpc("apply_advertisement_payment", {
    p_record_id: recordId,
    p_payment_id: paymentId,
    p_status: status,
    p_detail: String(paymentData?.status_detail ?? "").trim() || null,
    p_amount: amount,
    p_currency: String(paymentData?.currency_id ?? "").toUpperCase(),
  });
  if (error || !data?.ok) return { handled: true, ok: false, status: 503, error: "No se pudo actualizar el pago de publicidad." };
  return { handled: true, ok: true, status: 200, advertisementStatus: data.advertisement_status };
};
