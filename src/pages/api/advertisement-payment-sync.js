/* Confirma desde la cuenta de plataforma el pago que el usuario acaba de realizar. */
import { jsonResponse } from "../../lib/apiResponse.js";
import { applyAdvertisementPayment, ADVERTISEMENT_REFERENCE_PREFIX } from "../../lib/advertisementPayments.js";
import { readJsonBody } from "../../lib/serverRequest.js";
import { checkRateLimit } from "../../lib/serverRateLimit.js";
import { getAuthenticatedUser } from "../../lib/serverAuth.js";
import { getSupabaseAdmin } from "../../lib/supabaseServer.js";

export const POST = async ({ request }) => {
  const rate = await checkRateLimit({ request, routeKey: "advertisement-payment-sync", windowMs: 60_000, max: 20 });
  if (!rate.allowed) return jsonResponse({ error: "Demasiadas solicitudes." }, 429);
  const supabaseAdmin = getSupabaseAdmin();
  const accessToken = String(process.env.MERCADOPAGO_ACCESS_TOKEN ?? "").trim();
  if (!supabaseAdmin || !accessToken) return jsonResponse({ error: "Servicio no disponible." }, 503);
  const auth = await getAuthenticatedUser(supabaseAdmin, request);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  const body = await readJsonBody(request, { maxBytes: 5_000 });
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const recordId = String(body.data?.payment_record_id ?? "").trim();
  const { data: record } = await supabaseAdmin.from("advertisement_payments")
    .select("id,user_id,payment_id").eq("id", recordId).eq("user_id", auth.user.id).maybeSingle();
  if (!record) return jsonResponse({ error: "Comprobante no encontrado." }, 404);
  const endpoint = record.payment_id
    ? `https://api.mercadopago.com/v1/payments/${encodeURIComponent(record.payment_id)}`
    : `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(`${ADVERTISEMENT_REFERENCE_PREFIX}${record.id}`)}&sort=date_created&criteria=desc`;
  try {
    const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8_000) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) return jsonResponse({ error: "Mercado Pago no pudo confirmar el estado." }, 502);
    // Rechazar resultados incompletos o que no correspondan al comprobante propio.
    const reference = `${ADVERTISEMENT_REFERENCE_PREFIX}${record.id}`;
    if (!record.payment_id && (!Array.isArray(payload?.results) || Number(payload.paging?.total ?? payload.results.length) > payload.results.length)) {
      return jsonResponse({ error: "No se pudo verificar el resultado completo de Mercado Pago." }, 502);
    }
    const payment = record.payment_id ? payload : payload.results.find((item) => item.status === "approved") ?? payload.results[0];
    if (!payment) return jsonResponse({ status: "pending", advertisement_status: "awaiting_payment" });
    if (payment.external_reference !== reference || (record.payment_id && String(payment.id) !== String(record.payment_id))) {
      return jsonResponse({ error: "El pago recibido no coincide con el comprobante." }, 409);
    }
    const result = await applyAdvertisementPayment(supabaseAdmin, payment);
    return result.ok
      ? jsonResponse({ status: payment.status, advertisement_status: result.advertisementStatus ?? null })
      : jsonResponse({ error: result.error }, result.status ?? 500);
  } catch {
    return jsonResponse({ error: "No se pudo consultar Mercado Pago." }, 502);
  }
};

