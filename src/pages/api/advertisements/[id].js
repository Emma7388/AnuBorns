/* API privada: actualiza el material de una publicidad propia sin aceptar estados sensibles. */
import { jsonResponse } from "../../../lib/apiResponse.js";
import { isArchiveColumnUnavailable } from "../../../lib/advertisementArchive.js";
import { sanitizeAdvertisementInput } from "../../../lib/advertisementInput.js";
import { getOwnedAdvertisementImagePath } from "../../../lib/advertisementImages.js";
import { readJsonBody } from "../../../lib/serverRequest.js";
import { checkRateLimit } from "../../../lib/serverRateLimit.js";
import { getAuthenticatedUser } from "../../../lib/serverAuth.js";
import { getSupabaseAdmin } from "../../../lib/supabaseServer.js";
import { verifyClosedAdvertisementPreference } from "../../../lib/advertisementPreferenceClosure.js";
import { ADVERTISEMENT_REFERENCE_PREFIX, applyAdvertisementPayment } from "../../../lib/advertisementPayments.js";
import { findAdvertisementOrder, cancelAdvertisementOrder, applyAdvertisementOrder } from "../../../lib/advertisementOrders.js";

export const PATCH = async ({ request, params }) => {
  const rate = await checkRateLimit({ request, routeKey: "advertisements-update", windowMs: 60_000, max: 20 });
  if (!rate.allowed) return jsonResponse({ error: "Demasiadas solicitudes." }, 429);
  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) return jsonResponse({ error: "Servicio no disponible." }, 503);
  const auth = await getAuthenticatedUser(supabaseAdmin, request);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  const fetchCurrent = (withArchive, withRetirement = false) => supabaseAdmin.from("advertisements").select((withArchive ? "id,status,image_url,archived_at" : "id,status,image_url") + (withRetirement ? ",retirement_started_at" : ""))
    .eq("id", params.id).eq("user_id", auth.user.id).maybeSingle();
  let archiveAvailable = true;
  let retirementAvailable = true;
  let { data: current, error: currentError } = await fetchCurrent(true, true);
  if (String(currentError?.code ?? "") === "42703" && /retirement_started_at/i.test(String(currentError?.message ?? ""))) { retirementAvailable = false; ({ data: current, error: currentError } = await fetchCurrent(true)); }
  if (isArchiveColumnUnavailable(currentError)) { archiveAvailable = false; retirementAvailable = false; ({ data: current, error: currentError } = await fetchCurrent(false)); }
  if (currentError) return jsonResponse({ error: "No se pudo consultar la publicidad." }, 503);
  if (!current) return jsonResponse({ error: "Publicidad no encontrada." }, 404);
  if (current.archived_at) return jsonResponse({ error: "La publicidad ya fue retirada." }, 409);
  if (current.retirement_started_at) return jsonResponse({ error: "La publicidad está en proceso de retiro." }, 409);
  const body = await readJsonBody(request, { maxBytes: 5_000 });
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const parsed = sanitizeAdvertisementInput(body.data, { partial: true });
  if (!parsed.ok) return jsonResponse({ error: parsed.errors[0] }, 400);
  const imageUrl = Object.hasOwn(body.data ?? {}, "image_url") ? String(body.data.image_url ?? "").trim() : undefined;
  if (imageUrl !== undefined) {
    if (!getOwnedAdvertisementImagePath(imageUrl, { userId: auth.user.id, advertisementId: current.id })) {
      return jsonResponse({ error: "La imagen no pertenece a esta publicidad." }, 400);
    }
    parsed.data.image_url = imageUrl;
    if (["paid_pending_material", "rejected"].includes(current.status)) parsed.data.status = "pending_review";
  }
  if (Object.keys(parsed.data).length === 0) return jsonResponse({ error: "No hay cambios válidos." }, 400);
  // No sobrescribir una cancelación o revisión que ocurrió durante la carga.
  let update = supabaseAdmin.from("advertisements").update(parsed.data)
    .eq("id", current.id).eq("user_id", auth.user.id).eq("status", current.status);
  if (archiveAvailable) update = update.is("archived_at", null);
  if (retirementAvailable) update = update.is("retirement_started_at", null);
  const { data, error } = await update.select("id,brand_name,image_url,link_to_catalog,status,starts_at,expires_at,review_note,created_at,updated_at").single();
  return error ? jsonResponse({ error: "No se pudo actualizar la publicidad." }, 500) : jsonResponse({ advertisement: data });
};


// Coordina el bloqueo local, la consulta externa y el retiro definitivo.
export const DELETE = async ({ request, params }) => {
  const rate = await checkRateLimit({ request, routeKey: "advertisements-archive", windowMs: 60_000, max: 20 });
  if (!rate.allowed) return jsonResponse({ error: "Demasiadas solicitudes." }, 429);
  const admin = getSupabaseAdmin();
  if (!admin) return jsonResponse({ error: "Servicio no disponible." }, 503);
  const auth = await getAuthenticatedUser(admin, request);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(params.id ?? ""))) return jsonResponse({ error: "Publicidad no encontrada." }, 404);
  // Mientras Orders no esté habilitado, conservar el retiro ya desplegado.
  if (process.env.ADVERTISEMENT_ORDERS_ENABLED !== "true") {
    // Ante un rollback, no retirar sin cancelar una orden creada previamente.
    const { data: pending, error: pendingError } = await admin.from("advertisement_payments").select("id,checkout_kind").eq("advertisement_id", params.id).eq("user_id", auth.user.id).eq("status", "pending").limit(1).maybeSingle();
    const missingKind = String(pendingError?.code ?? "") === "42703" && /checkout_kind/i.test(String(pendingError?.message ?? ""));
    if ((pendingError && !missingKind) || pending?.checkout_kind === "order") return jsonResponse({ error: "No pudimos verificar el pago. Intentá nuevamente más tarde." }, 503);
    const { data, error } = await admin.rpc("archive_advertisement", { p_ad_id: params.id, p_user_id: auth.user.id });
    if (error) return jsonResponse({ error: String(error.message ?? "").includes("advertisement_not_found") ? "Publicidad no encontrada." : "No se pudo retirar la publicidad." }, String(error.message ?? "").includes("advertisement_not_found") ? 404 : 503);
    return jsonResponse({ advertisement: data });
  }
  const { data: retirement, error: startError } = await admin.rpc("begin_advertisement_retirement", { p_ad_id: params.id, p_user_id: auth.user.id });
  if (startError || !retirement) return jsonResponse({ error: String(startError?.message ?? "").includes("advertisement_not_found") ? "Publicidad no encontrada." : "No pudimos verificar el pago. Intentá nuevamente más tarde." }, String(startError?.message ?? "").includes("advertisement_not_found") ? 404 : 503);
  if (retirement.payment_id) {
    const token = String(process.env.MERCADOPAGO_ACCESS_TOKEN ?? "").trim();
    if (!token) return jsonResponse({ error: "No pudimos verificar el pago. Intentá nuevamente más tarde." }, 503);
    const { data: payment, error: paymentError } = await admin.from("advertisement_payments").select("id,checkout_kind,mp_order_id,created_at").eq("id", retirement.payment_id).eq("user_id", auth.user.id).eq("advertisement_id", params.id).maybeSingle();
    if (paymentError || !payment) return jsonResponse({ error: "No pudimos verificar el pago. Intentá nuevamente más tarde." }, 503);
    if (payment.checkout_kind === "order") {
      let orderId = payment.mp_order_id;
      if (!orderId) {
        // Si se perdió la respuesta, recuperar sin crear una orden nueva.
        const found = await findAdvertisementOrder({ token, recordId: payment.id, createdAt: payment.created_at });
        if (found.state !== "found") return jsonResponse({ error: "No pudimos verificar el pago. Intentá nuevamente más tarde." }, 503);
        const { data: saved, error: saveError } = await admin.rpc("save_advertisement_order", { p_record_id: payment.id, p_user_id: auth.user.id, p_order_id: found.orderId, p_checkout_url: found.checkoutUrl });
        if (saveError || !saved) return jsonResponse({ error: "No pudimos verificar el pago. Intentá nuevamente más tarde." }, 503);
        orderId = found.orderId;
      }
      const result = await cancelAdvertisementOrder({ token, recordId: payment.id, orderId });
      if (!result.order) return jsonResponse({ error: "No pudimos verificar el pago. Intentá nuevamente más tarde." }, 503);
      const applied = await applyAdvertisementOrder(admin, result.order);
      if (!applied.ok) return jsonResponse({ error: "No pudimos actualizar el pago. Intentá nuevamente más tarde." }, 503);
      if (result.state !== "canceled") return jsonResponse({ error: "Mercado Pago registró un movimiento. Revisá el comprobante antes de retirar la publicidad." }, 409);
      const { data, error } = await admin.rpc("finish_canceled_advertisement_order", { p_ad_id: params.id, p_user_id: auth.user.id, p_record_id: payment.id, p_order_id: orderId });
      if (error || !data?.closed) return jsonResponse({ error: "El estado del pago cambió. Intentá nuevamente más tarde." }, 409);
      return jsonResponse({ advertisement: data });
    }
    // En preferencias históricas no se presupone que un checkout abierto se cerró.
    if (!retirement.preference_id || retirement.provider_payment_id) return jsonResponse({ error: "No pudimos verificar el pago. Intentá nuevamente más tarde." }, 503);
    const outcome = await verifyClosedAdvertisementPreference({ accessToken: token, preferenceId: retirement.preference_id, reference: `${ADVERTISEMENT_REFERENCE_PREFIX}${retirement.payment_id}` });
    // Registrar todos los intentos que MP devolvió antes de decidir el resultado.
    for (const payment of outcome.payments ?? []) {
      const applied = await applyAdvertisementPayment(admin, payment);
      if (!applied.ok) return jsonResponse({ error: "No pudimos verificar el pago. Intentá nuevamente más tarde." }, 503);
    }
    if (outcome.state === "payment_found") return jsonResponse({ error: "Mercado Pago registró un pago. Revisá el comprobante antes de retirar la publicidad." }, 409);
    if (outcome.state !== "closed") return jsonResponse({ error: "No pudimos verificar el pago. Intentá nuevamente más tarde." }, 503);
    const { data, error } = await admin.rpc("finish_unpaid_advertisement_retirement", { p_ad_id: params.id, p_user_id: auth.user.id, p_payment_id: retirement.payment_id, p_preference_id: retirement.preference_id });
    if (error || !data?.closed) return jsonResponse({ error: "El estado del pago cambió. Intentá nuevamente más tarde." }, 409);
    return jsonResponse({ advertisement: data });
  }
  const { data, error } = await admin.rpc("archive_advertisement", { p_ad_id: params.id, p_user_id: auth.user.id });
  if (error) return jsonResponse({ error: "No se pudo retirar la publicidad. Intentá nuevamente más tarde." }, 503);
  return jsonResponse({ advertisement: data });
};
