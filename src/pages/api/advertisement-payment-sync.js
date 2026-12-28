/* Confirma desde la cuenta de plataforma el pago que el usuario acaba de realizar. */
import { jsonResponse } from "../../lib/apiResponse.js";
import { applyAdvertisementPayment, ADVERTISEMENT_REFERENCE_PREFIX } from "../../lib/advertisementPayments.js";
import { classifyAdvertisementPayments } from "../../lib/advertisementPaymentSearch.js";
import { applyAdvertisementOrder } from "../../lib/advertisementOrders.js";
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
  const fetchRecord = (withOrders) => supabaseAdmin.from("advertisement_payments")
    .select(withOrders ? "id,user_id,payment_id,checkout_kind,mp_order_id" : "id,user_id,payment_id").eq("id", recordId).eq("user_id", auth.user.id).maybeSingle();
  let { data: record, error: recordError } = await fetchRecord(true);
  if (String(recordError?.code ?? "") === "42703" && /checkout_kind|mp_order_id/i.test(String(recordError?.message ?? ""))) ({ data: record, error: recordError } = await fetchRecord(false));
  if (recordError) return jsonResponse({ error: "No se pudo consultar el comprobante." }, 503);
  if (!record) return jsonResponse({ error: "Comprobante no encontrado." }, 404);
  if (record.checkout_kind === "order") {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(record.mp_order_id ?? ""))) return jsonResponse({ error: "Todavía no pudimos verificar la orden." }, 503);
    try {
      const response = await fetch(`https://api.mercadopago.com/v1/orders/${encodeURIComponent(record.mp_order_id)}`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8_000) });
      if (!response.ok) return jsonResponse({ error: "Mercado Pago no pudo confirmar el estado." }, 502);
      const order = await response.json();
      const result = await applyAdvertisementOrder(supabaseAdmin, order);
      if (!result.ok) return jsonResponse({ error: "No se pudo verificar la orden." }, 503);
      return jsonResponse({ status: result.status === "verification_pending" ? "pending" : result.status });
    } catch { return jsonResponse({ error: "No se pudo consultar Mercado Pago." }, 502); }
  }
  // Consultar todos los intentos: un rechazo previo no debe ocultar otra aprobación.
  const endpoint = `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(`${ADVERTISEMENT_REFERENCE_PREFIX}${record.id}`)}&sort=date_created&criteria=desc`;
  try {
    const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8_000) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) return jsonResponse({ error: "Mercado Pago no pudo confirmar el estado." }, 502);
    // Rechazar resultados incompletos o que no correspondan al comprobante propio.
    const reference = `${ADVERTISEMENT_REFERENCE_PREFIX}${record.id}`;
    const search = classifyAdvertisementPayments(payload, reference);
    if (!search.latest) return jsonResponse({ status: "pending", advertisement_status: "awaiting_payment" });
    let result;
    for (const payment of search.payments) {
      result = await applyAdvertisementPayment(supabaseAdmin, payment);
      if (!result.ok) return jsonResponse({ error: result.error }, result.status ?? 500);
    }
    return jsonResponse({ status: search.latest.status, advertisement_status: result?.advertisementStatus ?? null });
  } catch {
    return jsonResponse({ error: "No se pudo consultar Mercado Pago." }, 502);
  }
};

