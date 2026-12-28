/* Consultas y solicitudes de posventa; no realiza reembolsos ni cambia stock. */
import { jsonResponse } from "../../lib/apiResponse.js";
import { getAuthenticatedUser } from "../../lib/serverAuth.js";
import { readJsonBody } from "../../lib/serverRequest.js";
import { checkRateLimit } from "../../lib/serverRateLimit.js";
import { getSupabaseAdmin } from "../../lib/supabaseServer.js";
import { validateAfterSalesRequest } from "../../lib/afterSalesPolicy.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CASE_FIELDS = "id,order_id,order_item_id,buyer_id,seller_id,kind,reason,quantity,status,replacement_product_id,replacement_title,replacement_price,replacement_currency,created_at,updated_at";

/* Comparte límites y autenticación entre las operaciones del comprador/vendedor. */
async function getContext(request, max) {
  const rate = await checkRateLimit({ request, routeKey: "after-sales", windowMs: 60_000, max });
  if (!rate.allowed) return { response: jsonResponse({ error: "Demasiadas solicitudes. Intentá más tarde." }, 429) };
  const admin = getSupabaseAdmin();
  if (!admin) return { response: jsonResponse({ error: "Servicio no disponible." }, 503) };
  const auth = await getAuthenticatedUser(admin, request);
  if (!auth.ok) return { response: jsonResponse({ error: auth.error }, auth.status) };
  if (!UUID.test(String(auth.user.id ?? ""))) return { response: jsonResponse({ error: "Sesión inválida." }, 401) };
  return { admin, user: auth.user };
}

/* Solo devuelve reclamos en los que la sesión participa como comprador o vendedor. */
export const GET = async ({ request }) => {
  try {
    const context = await getContext(request, 60);
    if (context.response) return context.response;
    const userId = context.user.id;
    const { data, error } = await context.admin.from("after_sales_cases")
      .select(CASE_FIELDS)
      .or(`buyer_id.eq.${userId},seller_id.eq.${userId}`)
      .order("created_at", { ascending: false }).limit(100);
    if (error) return jsonResponse({ error: "No se pudieron consultar las solicitudes." }, 503);
    const rows = data ?? [];
    const itemIds = [...new Set(rows.map((item) => String(item.order_item_id)).filter(Boolean))];
    const productIds = [...new Set(rows.map((item) => item.replacement_product_id).filter(Boolean))];
    const caseIds = rows.map((item) => item.id);
    const [itemsResult, productsResult, eventsResult] = await Promise.all([
      itemIds.length ? context.admin.from("order_items").select("id,name").in("id", itemIds) : { data: [] },
      productIds.length ? context.admin.from("products").select("id,title").in("id", productIds) : { data: [] },
      caseIds.length ? context.admin.from("after_sales_events").select("case_id,event,note,created_at").in("case_id", caseIds).order("created_at", { ascending: true }).limit(500) : { data: [] },
    ]);
    if (itemsResult.error || productsResult.error || eventsResult.error) return jsonResponse({ error: "No se pudo cargar el detalle de las solicitudes." }, 503);
    const itemNames = new Map((itemsResult.data ?? []).map((item) => [String(item.id), item.name]));
    const productNames = new Map((productsResult.data ?? []).map((item) => [item.id, item.title]));
    const events = new Map();
    for (const event of eventsResult.data ?? []) {
      const history = events.get(event.case_id) ?? [];
      history.push({ event: event.event, note: event.note, created_at: event.created_at });
      events.set(event.case_id, history);
    }
    const cases = rows.map(({ buyer_id, seller_id, ...item }) => ({
      ...item, role: buyer_id === userId ? "buyer" : seller_id === userId ? "seller" : "",
      item_name: itemNames.get(String(item.order_item_id)) || "Producto no disponible",
      replacement_name: item.replacement_title || (item.replacement_product_id ? productNames.get(item.replacement_product_id) || "Publicación no disponible" : null),
      events: events.get(item.id) ?? [],
    }));
    return jsonResponse({ cases });
  } catch {
    return jsonResponse({ error: "No se pudieron consultar las solicitudes." }, 500);
  }
};

/* La RPC verifica nuevamente propiedad, estado, cantidad y concurrencia. */
export const POST = async ({ request }) => {
  try {
    const context = await getContext(request, 20);
    if (context.response) return context.response;
    const body = await readJsonBody(request, { maxBytes: 6_000 });
    if (!body.ok) return jsonResponse({ error: body.error }, body.status);
    const validated = validateAfterSalesRequest(body.data);
    if (!validated.ok) return jsonResponse({ error: validated.error }, 400);
    const { orderId, itemId, type, reason, quantity } = validated.value;
    const { data, error } = await context.admin.rpc("request_after_sale", {
      p_actor: context.user.id, p_order: orderId, p_item: itemId,
      p_kind: type, p_reason: reason, p_quantity: quantity,
    });
    if (error) {
      const code = String(error.message ?? "");
      if (code.includes("after_sales_case_open")) return jsonResponse({ error: "Ya hay una solicitud abierta para esta compra." }, 409);
      if (code.includes("quantity_not_available")) return jsonResponse({ error: "La cantidad supera las unidades disponibles para solicitar." }, 409);
      if (code.includes("refund_requires_review")) return jsonResponse({ error: "La compra tiene un cambio previo y necesita revisión." }, 409);
      if (["order_not_available", "item_not_available", "seller_not_available"].some((value) => code.includes(value))) {
        return jsonResponse({ error: "No se encontró una compra válida para esta solicitud." }, 404);
      }
      if (code.includes("order_not_eligible")) return jsonResponse({ error: "Esta compra no tiene un pago aprobado." }, 409);
      return jsonResponse({ error: "No se pudo registrar la solicitud." }, 503);
    }
    return jsonResponse({ ok: true, caseId: data }, 201);
  } catch {
    return jsonResponse({ error: "No se pudo registrar la solicitud." }, 500);
  }
};
