/* Cobro y ciclo de vigencia de Nuestras firmas, aislado de las publicaciones de productos. */
export const ADVERTISEMENT_MONTHLY_PRICE = 5000;
export const ADVERTISEMENT_DURATION_DAYS = 30;
export const ADVERTISEMENT_REFERENCE_PREFIX = "advertisement:";

export const getAdvertisementPaymentIdFromReference = (value) => {
  const reference = String(value ?? "").trim();
  return reference.startsWith(ADVERTISEMENT_REFERENCE_PREFIX)
    ? reference.slice(ADVERTISEMENT_REFERENCE_PREFIX.length).trim()
    : "";
};

const getAdvertisementNextStatus = (advertisement) =>
  advertisement?.image_url ? "pending_review" : "paid_pending_material";

export const applyAdvertisementPayment = async (supabaseAdmin, paymentData) => {
  const paymentRecordId = getAdvertisementPaymentIdFromReference(paymentData?.external_reference);
  if (!paymentRecordId) return { handled: false };

  const { data: payment, error } = await supabaseAdmin
    .from("advertisement_payments")
    .select("id,advertisement_id,user_id,amount,currency,status,payment_id,approved_at")
    .eq("id", paymentRecordId)
    .maybeSingle();
  if (error || !payment) return { handled: true, ok: false, status: 404, error: "Pago de publicidad no encontrado." };

  const amount = Number(paymentData?.transaction_amount ?? 0);
  const currency = String(paymentData?.currency_id ?? "").toUpperCase();
  const mpStatus = String(paymentData?.status ?? "").toLowerCase();
  const amountMatches = Math.abs(amount - Number(payment.amount)) < 0.01;
  const currencyMatches = currency === String(payment.currency).toUpperCase();
  const approved = mpStatus === "approved" && amountMatches && currencyMatches;
  const nextPaymentStatus = approved
    ? "approved"
    : ["rejected", "cancelled", "refunded"].includes(mpStatus) ? mpStatus : "pending";
  const paymentId = String(paymentData?.id ?? "").trim();
  const now = new Date().toISOString();

  // Mercado Pago puede reenviar una aprobación. Una revisión administrativa ya
  // realizada no debe retroceder de estado por recibir el mismo evento otra vez.
  if (approved && payment.status === "approved" && String(payment.payment_id ?? "") === paymentId) {
    const { data: advertisement } = await supabaseAdmin.from("advertisements")
      .select("status").eq("id", payment.advertisement_id).eq("user_id", payment.user_id).maybeSingle();
    return { handled: true, ok: true, status: 200, advertisementStatus: advertisement?.status ?? "pending_review" };
  }

  const { error: paymentError } = await supabaseAdmin.from("advertisement_payments").update({
    status: nextPaymentStatus,
    payment_id: paymentId || null,
    payment_status: mpStatus || null,
    payment_detail: !amountMatches ? "amount_mismatch" : !currencyMatches ? "currency_mismatch" : String(paymentData?.status_detail ?? "").trim() || null,
    approved_at: approved ? (payment.approved_at ?? now) : payment.approved_at ?? null,
    updated_at: now,
  }).eq("id", payment.id);
  if (paymentError) return { handled: true, ok: false, status: 500, error: "No se pudo guardar el pago de publicidad." };

  if (approved) {
    const { data: advertisement, error: advertisementError } = await supabaseAdmin
      .from("advertisements")
      .select("id,image_url,status")
      .eq("id", payment.advertisement_id).eq("user_id", payment.user_id).maybeSingle();
    if (advertisementError || !advertisement) return { handled: true, ok: false, status: 404, error: "Publicidad no encontrada." };
    const { error: updateError } = await supabaseAdmin.from("advertisements").update({
      status: getAdvertisementNextStatus(advertisement),
      review_note: null,
      reviewed_at: null,
      reviewed_by: null,
    }).eq("id", advertisement.id).eq("user_id", payment.user_id);
    return updateError
      ? { handled: true, ok: false, status: 500, error: "No se pudo preparar la publicidad para revisión." }
      : { handled: true, ok: true, status: 200, advertisementStatus: getAdvertisementNextStatus(advertisement) };
  }

  if (nextPaymentStatus === "refunded") {
    await supabaseAdmin.from("advertisements").update({ status: "cancelled" })
      .eq("id", payment.advertisement_id).eq("user_id", payment.user_id);
  }
  return { handled: true, ok: true, status: 200, advertisementStatus: nextPaymentStatus === "pending" ? "awaiting_payment" : "draft" };
};

