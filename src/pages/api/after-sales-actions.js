/* Acciones autenticadas de cambios y decisión de stock; no ejecuta pagos. */
import { jsonResponse } from "../../lib/apiResponse.js";
import { getAuthenticatedUser } from "../../lib/serverAuth.js";
import { readJsonBody } from "../../lib/serverRequest.js";
import { checkRateLimit } from "../../lib/serverRateLimit.js";
import { getSupabaseAdmin } from "../../lib/supabaseServer.js";
import { validateAfterSalesNote, validateReturnedStockDecision } from "../../lib/afterSalesPolicy.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/* Reutiliza la identidad validada por Supabase, nunca un vendedor enviado por el cliente. */
async function contextFor(request) {
  const rate = await checkRateLimit({ request, routeKey: "after-sales-actions", windowMs: 60_000, max: 40 });
  if (!rate.allowed) return { response: jsonResponse({ error: "Demasiadas solicitudes." }, 429) };
  const admin = getSupabaseAdmin();
  if (!admin) return { response: jsonResponse({ error: "Servicio no disponible." }, 503) };
  const auth = await getAuthenticatedUser(admin, request);
  if (!auth.ok) return { response: jsonResponse({ error: auth.error }, auth.status) };
  return { admin, user: auth.user };
}

/* Lista unidades reembolsadas sin decisión o publicaciones propias de reemplazo. */
export const GET = async ({ request }) => {
  try {
    const context = await contextFor(request);
    if (context.response) return context.response;
    const { searchParams } = new URL(request.url);
    if (searchParams.get("view") === "stock") {
      const { data, error } = await context.admin.from("after_sales_stock_holds")
        .select("order_id,product_id,quantity,disposition,created_at")
        .eq("seller_id", context.user.id).eq("disposition", "pending")
        .order("created_at", { ascending: false }).limit(100);
      if (error) return jsonResponse({ error: "No se pudieron consultar las unidades pendientes." }, 503);
      const ids = [...new Set((data ?? []).map((item) => String(item.product_id ?? "")).filter((id) => UUID.test(id)))];
      const { data: products } = ids.length
        ? await context.admin.from("products").select("id,title").eq("user_id", context.user.id).in("id", ids)
        : { data: [] };
      const names = new Map((products ?? []).map((item) => [String(item.id), item.title]));
      return jsonResponse({ holds: (data ?? []).map((item) => ({ ...item, product_name: names.get(item.product_id) || "Producto no disponible" })) });
    }
    const caseId = String(searchParams.get("caseId") ?? "").trim();
    if (!UUID.test(caseId)) return jsonResponse({ error: "Solicitud inválida." }, 400);
    const { data: claim, error: caseError } = await context.admin.from("after_sales_cases")
      .select("id,seller_id,kind,status,quantity").eq("id", caseId).eq("seller_id", context.user.id).maybeSingle();
    if (caseError || !claim || claim.kind !== "exchange" || claim.status !== "requested") {
      return jsonResponse({ error: "Solicitud no disponible." }, 404);
    }
    const { data, error } = await context.admin.from("products")
      .select("id,title,stock,price,currency,publication_type,publication_status,publication_expires_at")
      .eq("user_id", context.user.id).eq("publication_status", "active").gte("stock", claim.quantity)
      .order("created_at", { ascending: false }).limit(100);
    if (error) return jsonResponse({ error: "No se pudieron consultar las publicaciones." }, 503);
    const now = Date.now();
    const products = (data ?? []).filter((p) => p.publication_type !== "monthly" ||
      (p.publication_expires_at && Date.parse(p.publication_expires_at) > now))
      .map(({ id, title, stock, price, currency }) => ({ id, title, stock, price, currency }));
    return jsonResponse({ products });
  } catch {
    return jsonResponse({ error: "No se pudieron consultar los datos." }, 500);
  }
};

/* Cada acción termina en una RPC que toma bloqueos y vuelve a validar al actor. */
export const POST = async ({ request }) => {
  try {
    const context = await contextFor(request);
    if (context.response) return context.response;
    const body = await readJsonBody(request, { maxBytes: 4_000 });
    if (!body.ok) return jsonResponse({ error: body.error }, body.status);
    const value = body.data;
    if (!value || typeof value !== "object" || Array.isArray(value)) return jsonResponse({ error: "Acción inválida." }, 400);
    const action = String(value.action ?? "");
    let rpc = "";
    let params = {};
    if (action === "choose_replacement" && UUID.test(String(value.caseId ?? "")) && UUID.test(String(value.productId ?? ""))) {
      rpc = "reserve_after_sales_exchange";
      params = { p_actor: context.user.id, p_case: value.caseId, p_replacement: value.productId };
    } else if (action === "release_replacement" && UUID.test(String(value.caseId ?? ""))) {
      rpc = "release_after_sales_replacement";
      params = { p_actor: context.user.id, p_case: value.caseId };
    } else if (action === "withdraw_request" && UUID.test(String(value.caseId ?? ""))) {
      rpc = "withdraw_after_sale";
      params = { p_actor: context.user.id, p_case: value.caseId };
    } else if (action === "request_review" && UUID.test(String(value.caseId ?? ""))) {
      const note = validateAfterSalesNote(value.note);
      if (!note.ok) return jsonResponse({ error: note.error }, 400);
      rpc = "escalate_after_sale";
      params = { p_actor: context.user.id, p_case: value.caseId, p_note: note.value };
    } else if (action === "receive_exchange" && UUID.test(String(value.caseId ?? ""))) {
      const decision = validateReturnedStockDecision(value);
      if (!decision.ok) return jsonResponse({ error: decision.error }, 400);
      rpc = "receive_after_sales_exchange";
      params = { p_actor: context.user.id, p_case: value.caseId, p_decision: decision.value.decision, p_received: true };
    } else if (["replacement_ready", "replacement_received"].includes(action) && UUID.test(String(value.caseId ?? ""))) {
      rpc = "advance_after_sales_exchange";
      params = { p_actor: context.user.id, p_case: value.caseId, p_action: action };
    } else if (action === "decide_refunded_stock" && UUID.test(String(value.orderId ?? "")) && UUID.test(String(value.productId ?? ""))) {
      const decision = validateReturnedStockDecision(value);
      if (!decision.ok) return jsonResponse({ error: decision.error }, 400);
      rpc = "resolve_refunded_stock_hold";
      params = { p_actor: context.user.id, p_order: value.orderId, p_product: value.productId, p_decision: decision.value.decision, p_received: true };
    } else return jsonResponse({ error: "Acción inválida." }, 400);
    const { error } = await context.admin.rpc(rpc, params);
    if (error) {
      const message = String(error.message ?? "");
      if (message.includes("replacement_not_available")) return jsonResponse({ error: "La publicación elegida no tiene stock disponible." }, 409);
      if (message.includes("stock_cannot_be_restored")) return jsonResponse({ error: "No se puede reponer: verificá la publicación y el límite de stock." }, 409);
      if (message.includes("original_reservation_requires_review")) return jsonResponse({ error: "La reserva original necesita revisión." }, 409);
      return jsonResponse({ error: "No se pudo completar la acción. Revisá el estado e intentá nuevamente." }, 409);
    }
    return jsonResponse({ ok: true });
  } catch {
    return jsonResponse({ error: "No se pudo completar la acción." }, 500);
  }
};
