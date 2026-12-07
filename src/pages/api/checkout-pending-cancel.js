/* API: cancela checkouts pendientes cuando el comprador quita sus productos. */
import { cancelPendingCheckoutOrdersForCartProducts } from "../../lib/checkoutPendingOrders.js";
import { jsonResponse } from "../../lib/apiResponse.js";
import { readJsonBody } from "../../lib/serverRequest.js";
import { getAuthenticatedUser } from "../../lib/serverAuth.js";
import { checkRateLimit } from "../../lib/serverRateLimit.js";
import { getSupabaseAdmin } from "../../lib/supabaseServer.js";

const getProductIds = (value) => [
  ...new Set(
    (Array.isArray(value) ? value : [])
      .map((productId) => String(productId ?? "").trim())
      .filter((productId) => productId.length > 0 && productId.length <= 120),
  ),
].slice(0, 30);

/** @type {import("astro").APIRoute} */
export const POST = async ({ request }) => {
  try {
    const rate = await checkRateLimit({
      request,
      routeKey: "checkout-pending-cancel",
      windowMs: 60_000,
      max: 30,
    });
    if (!rate.allowed) {
      return jsonResponse({ error: "Demasiadas solicitudes. Intentá nuevamente en un minuto." }, 429);
    }

    const supabaseAdmin = getSupabaseAdmin();
    if (!supabaseAdmin) return jsonResponse({ error: "Servicio no disponible." }, 503);

    const auth = await getAuthenticatedUser(supabaseAdmin, request);
    if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);

    const body = await readJsonBody(request, { maxBytes: 5_000 });
    if (!body.ok) return jsonResponse({ error: body.error }, body.status);
    const productIds = getProductIds(body.data?.product_ids);
    if (productIds.length === 0) {
      return jsonResponse({ error: "No indicamos productos para cancelar el intento de pago." }, 400);
    }

    const result = await cancelPendingCheckoutOrdersForCartProducts(supabaseAdmin, {
      userId: auth.user.id,
      productIds,
    });
    if (!result.ok) {
      return jsonResponse({ error: "No se pudo cancelar el intento de pago pendiente." }, 500);
    }

    return jsonResponse({ ok: true, cancelled: result.count });
  } catch (error) {
    console.error("[checkout-pending-cancel] Unhandled error", error);
    return jsonResponse({ error: "No se pudo cancelar el intento de pago pendiente." }, 500);
  }
};
