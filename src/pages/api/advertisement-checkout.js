/* Crea el cobro directo de $5.000 para una publicidad; no usa OAuth del vendedor. */
import { MercadoPagoConfig, Preference } from "mercadopago";
import { jsonResponse } from "../../lib/apiResponse.js";
import { isArchiveColumnUnavailable } from "../../lib/advertisementArchive.js";
import { ADVERTISEMENT_MONTHLY_PRICE, ADVERTISEMENT_REFERENCE_PREFIX, applyAdvertisementPayment } from "../../lib/advertisementPayments.js";
import { classifyAdvertisementPayments } from "../../lib/advertisementPaymentSearch.js";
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
  const fetchAd = (withArchive) => supabaseAdmin.from("advertisements")
    .select(withArchive ? "id,brand_name,status,expires_at,archived_at" : "id,brand_name,status,expires_at")
    .eq("id", advertisementId).eq("user_id", auth.user.id).maybeSingle();
  let archiveAvailable = true;
  let { data: advertisement, error: adError } = await fetchAd(true);
  if (isArchiveColumnUnavailable(adError)) { archiveAvailable = false; ({ data: advertisement, error: adError } = await fetchAd(false)); }
  if (adError) return jsonResponse({ error: "No se pudo consultar la publicidad." }, 503);
  if (!advertisement) return jsonResponse({ error: "Publicidad no encontrada." }, 404);
  if (advertisement.archived_at) return jsonResponse({ error: "La publicidad fue retirada." }, 409);
  let advertisementStatus = advertisement.status;
  if (advertisementStatus === "approved" && Date.parse(advertisement.expires_at ?? "") <= Date.now()) {
    // No vencer una publicidad cuyo ciclo cambió desde la lectura anterior.
    const { data: expired, error: expiryError } = await supabaseAdmin.from("advertisements").update({ status: "expired" })
      .eq("id", advertisement.id).eq("user_id", auth.user.id).eq("status", "approved")
      .eq("expires_at", advertisement.expires_at).select("id").maybeSingle();
    if (expiryError || !expired) return jsonResponse({ error: "La publicidad cambió. Actualizá la página e intentá nuevamente." }, 409);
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
      if (!response.ok) throw new Error("payment_search_failed");
      // Guardar todos los intentos antes de decidir si es seguro reabrir el checkout.
      const search = classifyAdvertisementPayments(result, reference);
      for (const payment of search.payments) {
        const applied = await applyAdvertisementPayment(supabaseAdmin, payment);
        if (!applied.ok) return jsonResponse({ error: applied.error || "No se pudo actualizar el pago." }, applied.status ?? 500);
      }
      if (!search.mayResume) {
        return jsonResponse({ message: "Mercado Pago registró un pago. Revisá el estado de tu publicidad." });
      }
      if (pending.payment_id && search.payments.length === 0) {
        return jsonResponse({ error: "No se pudo confirmar el estado del pago registrado. Intentá nuevamente más tarde." }, 503);
      }
    } catch {
      return jsonResponse({ error: "No pudimos verificar el pago en Mercado Pago. Intentá nuevamente más tarde." }, 503);
    }
    // Una solicitud de retiro puede haber ocurrido durante la consulta a MP.
    if (archiveAvailable) {
      const { data: stillActive, error: activeError } = await supabaseAdmin.from("advertisements").select("id").eq("id", advertisement.id).eq("user_id", auth.user.id).is("archived_at", null).maybeSingle();
      if (activeError || !stillActive) return jsonResponse({ error: "La publicidad fue retirada o no pudo verificarse." }, 409);
    }
    if (!pending.init_point) return jsonResponse({ error: "El enlace de pago no está disponible. Contactá a soporte para revisarlo." }, 409);
    return jsonResponse({ init_point: pending.init_point, payment_record_id: pending.id, reused: true });
  }
  if (advertisementStatus === "awaiting_payment") {
    return jsonResponse({ error: "No encontramos un pago pendiente para retomar. Contactá a soporte para revisarlo." }, 409);
  }

  // Reservar comprobante y ciclo bajo un mismo bloqueo antes de llamar a MP.
  const { data: reservation, error: paymentError } = await supabaseAdmin.rpc("begin_advertisement_payment", {
    p_ad_id: advertisement.id,
    p_user_id: auth.user.id,
  });
  if (paymentError || !reservation?.payment_id) return jsonResponse({ error: "No se pudo iniciar el pago. Revisá el estado de la publicidad e intentá nuevamente." }, 409);
  const payment = { id: reservation.payment_id };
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
    // Guardar el enlace sobre el comprobante reservado; el ciclo ya fue asignado.
    const { data: savedPreference, error: preferenceSaveError } = await supabaseAdmin.from("advertisement_payments").update({ preference_id: String(response.id), init_point: String(response.init_point) })
      .eq("id", payment.id).eq("user_id", auth.user.id).eq("status", "pending")
      .select("id").maybeSingle();
    if (preferenceSaveError || !savedPreference) throw new Error("preference_save_failed");
    // No entregar un enlace nuevo si la publicidad se retiró durante la creación.
    if (archiveAvailable) {
      const { data: stillActive, error: activeError } = await supabaseAdmin.from("advertisements").select("id").eq("id", advertisement.id).eq("user_id", auth.user.id).is("archived_at", null).maybeSingle();
      if (activeError || !stillActive) return jsonResponse({ error: "La publicidad fue retirada o no pudo verificarse." }, 409);
    }
    return jsonResponse({ init_point: response.init_point, payment_record_id: payment.id });
  } catch (error) {
    // Un timeout no demuestra que Mercado Pago no haya creado la preferencia.
    // Mantener pendiente evita generar otra mientras se investiga el resultado.
    console.error("[advertisement-checkout] Preference failed", error);
    return jsonResponse({ error: "No se pudo crear el pago de publicidad." }, 502);
  }
};

