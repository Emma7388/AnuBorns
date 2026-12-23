/* Crea el cobro directo de $5.000 para una publicidad; no usa OAuth del vendedor. */
import { MercadoPagoConfig, Preference } from "mercadopago";
import { jsonResponse } from "../../lib/apiResponse.js";
import { ADVERTISEMENT_MONTHLY_PRICE, ADVERTISEMENT_REFERENCE_PREFIX, applyAdvertisementPayment } from "../../lib/advertisementPayments.js";
import { readJsonBody } from "../../lib/serverRequest.js";
import { checkRateLimit } from "../../lib/serverRateLimit.js";
import { getAuthenticatedUser } from "../../lib/serverAuth.js";
import { getSupabaseAdmin } from "../../lib/supabaseServer.js";

const getSiteUrl = () => {
  try {
    const url = new URL(String(process.env.SITE_URL ?? ""));
    return url.protocol === "https:" ? url.origin : "";
  } catch { return ""; }
};

export const POST = async ({ request }) => {
  const rate = await checkRateLimit({ request, routeKey: "advertisement-checkout", windowMs: 60_000, max: 10 });
  if (!rate.allowed) return jsonResponse({ error: "Demasiadas solicitudes." }, 429);
  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) return jsonResponse({ error: "Servicio no disponible." }, 503);
  const auth = await getAuthenticatedUser(supabaseAdmin, request);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  // No se revela el estado de Mercado Pago a visitantes sin sesión.
  const accessToken = String(process.env.MERCADOPAGO_ACCESS_TOKEN ?? "").trim();
  const siteUrl = getSiteUrl();
  if (!accessToken || !siteUrl) return jsonResponse({ error: "El cobro de publicidad no está configurado." }, 503);
  const body = await readJsonBody(request, { maxBytes: 5_000 });
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const advertisementId = String(body.data?.advertisement_id ?? "").trim();
  const { data: advertisement } = await supabaseAdmin.from("advertisements")
    .select("id,brand_name,status,expires_at").eq("id", advertisementId).eq("user_id", auth.user.id).maybeSingle();
  if (!advertisement) return jsonResponse({ error: "Publicidad no encontrada." }, 404);
  let advertisementStatus = advertisement.status;
  if (advertisementStatus === "approved" && Date.parse(advertisement.expires_at ?? "") <= Date.now()) {
    await supabaseAdmin.from("advertisements").update({ status: "expired" })
      .eq("id", advertisement.id).eq("user_id", auth.user.id);
    advertisementStatus = "expired";
  }
  if (["paid_pending_material", "pending_review", "approved"].includes(advertisementStatus)) {
    return jsonResponse({ error: "Esta publicidad ya tiene un ciclo de pago o revisión en curso." }, 409);
  }

  // Consultar el intento del dueño antes de crear otra preferencia.
  const { data: pending, error: pendingError } = await supabaseAdmin.from("advertisement_payments")
    .select("id,init_point,payment_id").eq("advertisement_id", advertisement.id).eq("user_id", auth.user.id)
    .eq("status", "pending").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (pendingError) return jsonResponse({ error: "No se pudo consultar el pago pendiente." }, 503);
  if (pending?.id) {
    // Antes de reabrir la misma preferencia, confirmar que no existe un pago
    // iniciado o acreditado cuyo webhook todavía no haya llegado.
    try {
      const reference = `${ADVERTISEMENT_REFERENCE_PREFIX}${pending.id}`;
      const response = await fetch(`https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(reference)}&sort=date_created&criteria=desc`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(8_000),
      });
      const result = await response.json();
      if (!response.ok || !Array.isArray(result.results)) throw new Error("payment_search_failed");
      // Una respuesta parcial o de otra referencia no permite decidir si se puede continuar.
      if (Number(result.paging?.total ?? result.results.length) > result.results.length || result.results.some((item) => item.external_reference !== reference)) throw new Error("incomplete_payment_search");
      if (result.results.length > 0) {
        // Una aprobación prevalece sobre intentos posteriores rechazados.
        const payment = result.results.find((item) => item.status === "approved") ?? result.results[0];
        const applied = await applyAdvertisementPayment(supabaseAdmin, payment);
        if (!applied.ok) return jsonResponse({ error: applied.error || "No se pudo actualizar el pago." }, applied.status ?? 500);
        return jsonResponse({ message: ["paid_pending_material", "pending_review", "approved"].includes(applied.advertisementStatus) ? "Pago confirmado. Revisá el estado de tu publicidad." : "Mercado Pago registró un intento. Consultá su estado en el comprobante." });
      }
      if (pending.payment_id) {
        return jsonResponse({ error: "No se pudo confirmar el estado del pago registrado. Intentá nuevamente más tarde." }, 503);
      }
    } catch {
      return jsonResponse({ error: "No pudimos verificar el pago en Mercado Pago. Intentá nuevamente más tarde." }, 503);
    }
    if (!pending.init_point) return jsonResponse({ error: "El enlace de pago no está disponible. Contactá a soporte para revisarlo." }, 409);
    return jsonResponse({ init_point: pending.init_point, payment_record_id: pending.id, reused: true });
  }
  if (advertisementStatus === "awaiting_payment") {
    return jsonResponse({ error: "No encontramos un pago pendiente para retomar. Contactá a soporte para revisarlo." }, 409);
  }

  const { data: payment, error: paymentError } = await supabaseAdmin.from("advertisement_payments").insert({
    advertisement_id: advertisement.id,
    user_id: auth.user.id,
    amount: ADVERTISEMENT_MONTHLY_PRICE,
    currency: "ARS",
  }).select("id").single();
  if (paymentError || !payment?.id) return jsonResponse({ error: "No se pudo iniciar el pago de publicidad." }, 500);
  const reference = `${ADVERTISEMENT_REFERENCE_PREFIX}${payment.id}`;
  try {
    const preference = new Preference(new MercadoPagoConfig({ accessToken }));
    const response = await preference.create({ body: {
      items: [{ id: advertisement.id, title: `Publicidad mensual: ${advertisement.brand_name}`, quantity: 1, unit_price: ADVERTISEMENT_MONTHLY_PRICE, currency_id: "ARS" }],
      external_reference: reference,
      back_urls: {
        success: `${siteUrl}/publicidad?status=approved&payment=${payment.id}`,
        pending: `${siteUrl}/publicidad?status=pending&payment=${payment.id}`,
        failure: `${siteUrl}/publicidad?status=rejected&payment=${payment.id}`,
      },
      auto_return: "approved",
      notification_url: `${siteUrl}/api/mercadopago-webhook`,
      statement_descriptor: "ANUBORNS",
      payer: { email: auth.user.email ?? undefined },
    }});
    if (!response?.id || !response?.init_point) throw new Error("invalid_preference");
    // Guardar el enlace y el estado del anuncio; esta secuencia aún no es atómica.
    const { error: preferenceSaveError } = await supabaseAdmin.from("advertisement_payments").update({ preference_id: String(response.id), init_point: String(response.init_point) })
      .eq("id", payment.id).eq("user_id", auth.user.id).eq("status", "pending");
    if (preferenceSaveError) throw new Error("preference_save_failed");
    const { error: advertisementSaveError } = await supabaseAdmin.from("advertisements").update({ status: "awaiting_payment" })
      .eq("id", advertisement.id).eq("user_id", auth.user.id).in("status", ["draft", "expired", "cancelled"]);
    if (advertisementSaveError) throw new Error("advertisement_save_failed");
    return jsonResponse({ init_point: response.init_point, payment_record_id: payment.id });
  } catch (error) {
    // Un timeout no demuestra que Mercado Pago no haya creado la preferencia.
    // Mantener pendiente evita generar otra mientras se investiga el resultado.
    console.error("[advertisement-checkout] Preference failed", error);
    return jsonResponse({ error: "No se pudo crear el pago de publicidad." }, 502);
  }
};

