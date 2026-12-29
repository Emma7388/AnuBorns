/* Reembolso total iniciado por el vendedor; Mercado Pago confirma el resultado. */
import { jsonResponse } from "../../lib/apiResponse.js";
import { getAuthenticatedUser } from "../../lib/serverAuth.js";
import { readJsonBody } from "../../lib/serverRequest.js";
import { checkRateLimit } from "../../lib/serverRateLimit.js";
import { getSupabaseAdmin } from "../../lib/supabaseServer.js";
import { decryptMercadoPagoToken } from "../../lib/mercadopagoTokenCrypto.js";
import { safePaymentId, sameMoneyValue, validateFullRefundPayment, validateRefundConfirmation } from "../../lib/afterSalesRefundValidation.js";
import { mergeMercadoPagoPaymentDetail } from "../../lib/paymentStatus.js";
import { recordOrderPaymentMovement } from "../../lib/paymentMovement.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MP = "https://api.mercadopago.com";
const TIMEOUT = 8_000;

/* Resuelve usuario y aplica rate limit antes de consultar cualquier operación. */
async function contextFor(request) {
  const rate = await checkRateLimit({ request, routeKey: "after-sales-refund", windowMs: 60_000, max: 15 });
  if (!rate.allowed) return { response: jsonResponse({ error: "Demasiadas solicitudes." }, 429) };
  const admin = getSupabaseAdmin();
  if (!admin) return { response: jsonResponse({ error: "Servicio no disponible." }, 503) };
  const auth = await getAuthenticatedUser(admin, request);
  if (!auth.ok) return { response: jsonResponse({ error: auth.error }, auth.status) };
  return { admin, user: auth.user };
}

/* Comprueba que todos los ítems de la orden correspondan al vendedor autenticado. */
async function sellerOrder(admin, userId, orderId) {
  const { data: order, error } = await admin.from("orders")
    .select("id,user_id,status,total_amount,currency,payment_id,payment_status,payment_detail,preference_id").eq("id", orderId).maybeSingle();
  if (error || !order) return null;
  const { data: items, error: itemError } = await admin.from("order_items")
    .select("seller_user_id,product_id").eq("order_id", orderId);
  if (itemError || !items?.length) return null;
  const missing = items.filter((item) => !item.seller_user_id).map((item) => String(item.product_id ?? "")).filter(UUID.test.bind(UUID));
  let owners = new Map();
  if (missing.length) {
    const { data: products, error: productError } = await admin.from("products").select("id,user_id").in("id", missing);
    if (productError) return null;
    owners = new Map((products ?? []).map((product) => [String(product.id), product.user_id]));
  }
  if (items.some((item) => String(item.seller_user_id || owners.get(String(item.product_id)) || "") !== userId)) return null;
  return order;
}

/* Consulta el pago y su orden comercial con el OAuth privado del vendedor. */
async function loadMercadoPago(admin, userId, paymentId) {
  const { data: account, error } = await admin.from("seller_mercadopago_accounts")
    .select("access_token").eq("user_id", userId).maybeSingle();
  if (error || !account?.access_token) return { error: "Reconectá Mercado Pago para continuar." };
  const token = decryptMercadoPagoToken(account.access_token);
  const safeId = safePaymentId(paymentId);
  if (!token || !safeId) return { error: "No se pudo validar el pago." };
  const headers = { Authorization: `Bearer ${token}` };
  const paymentResponse = await fetch(`${MP}/v1/payments/${safeId}`, { headers, signal: AbortSignal.timeout(TIMEOUT) });
  if (!paymentResponse.ok) return { error: "No se pudo consultar el pago en Mercado Pago." };
  const payment = await paymentResponse.json();
  const merchantId = safePaymentId(payment?.order?.id);
  if (!merchantId) return { error: "No se pudo verificar la orden comercial; requiere revisión." };
  const merchantResponse = await fetch(`${MP}/merchant_orders/${merchantId}`, { headers, signal: AbortSignal.timeout(TIMEOUT) });
  if (!merchantResponse.ok) return { error: "No se pudo consultar la orden comercial." };
  const merchantOrder = await merchantResponse.json();
  if (safePaymentId(merchantOrder.id) !== merchantId) return { error: "La orden comercial necesita revisión." };
  return { payment, merchantOrder, headers, paymentId: safeId };
}

/* El modal recibe solo importe y moneda; los identificadores de pago quedan en servidor. */
export const GET = async ({ request }) => {
  try {
    const context = await contextFor(request);
    if (context.response) return context.response;
    const orderId = String(new URL(request.url).searchParams.get("orderId") ?? "").trim();
    if (!UUID.test(orderId)) return jsonResponse({ error: "Compra inválida." }, 400);
    const order = await sellerOrder(context.admin, context.user.id, orderId);
    if (!order) return jsonResponse({ error: "Venta no encontrada." }, 404);
    if (order.status !== "approved" || !safePaymentId(order.payment_id)) return jsonResponse({ error: "La venta no tiene un pago elegible." }, 409);
    return jsonResponse({ amount: order.total_amount, currency: order.currency });
  } catch {
    return jsonResponse({ error: "No se pudo consultar la venta." }, 500);
  }
};

/* La intención se persiste antes del envío y su ID es la clave idempotente. */
export const POST = async ({ request }) => {
  try {
    const context = await contextFor(request);
    if (context.response) return context.response;
    const body = await readJsonBody(request, { maxBytes: 2_000 });
    if (!body.ok) return jsonResponse({ error: body.error }, body.status);
    const orderId = String(body.data?.orderId ?? "").trim();
    const caseId = String(body.data?.caseId ?? "").trim();
    const action = String(body.data?.action ?? "submit");
    if (!UUID.test(orderId) || (caseId && !UUID.test(caseId)) || !["submit", "check"].includes(action)) return jsonResponse({ error: "Solicitud inválida." }, 400);
    if (action === "submit" && body.data?.confirmed !== true) return jsonResponse({ error: "Confirmá la devolución total de la venta." }, 400);
    const order = await sellerOrder(context.admin, context.user.id, orderId);
    if (!order) return jsonResponse({ error: "La venta no está disponible." }, 404);
    if (action === "check") {
      const { data: intent, error } = await context.admin.from("after_sales_refund_intents")
        .select("id,payment_id,status").eq("order_id", orderId).eq("seller_id", context.user.id).maybeSingle();
      if (error || !intent) return jsonResponse({ error: "No hay una devolución iniciada para esta venta." }, 404);
      if (intent.status === "confirmed" && order.status === "refunded") return jsonResponse({ ok: true, status: "confirmed" });
      if (!["submitted", "needs_review"].includes(intent.status) || intent.payment_id !== order.payment_id) {
        return jsonResponse({ error: "La devolución necesita revisión." }, 409);
      }
      const remote = await loadMercadoPago(context.admin, context.user.id, intent.payment_id);
      if (remote.error) return jsonResponse({ error: remote.error }, 502);
      if (!validateRefundConfirmation({ order, payment: remote.payment, merchantOrder: remote.merchantOrder })) {
        return jsonResponse({ ok: true, status: "pending" });
      }
      const detail = mergeMercadoPagoPaymentDetail(order.payment_detail, remote.payment?.status_detail, remote.payment);
      const { data: reconciled, error: reconcileError } = await context.admin.rpc("reconcile_after_sales_refund", {
        p_actor: context.user.id, p_intent: intent.id, p_payment_detail: detail,
      });
      if (reconcileError) return jsonResponse({ error: "La devolución confirmada necesita conciliación." }, 409);
      if (reconciled) await recordOrderPaymentMovement(context.admin, {
        order, orderId: order.id, source: "after-sales-refund-check", nextStatus: "refunded",
        paymentStatus: "refunded", paymentId: order.payment_id, paymentDetail: detail, paymentData: remote.payment,
      });
      return jsonResponse({ ok: true, status: "confirmed" });
    }
    if (order.status !== "approved") return jsonResponse({ error: "La venta no está disponible." }, 409);
    // El importe mostrado en el modal se compara con la orden real; nunca lo fija el cliente.
    if (!sameMoneyValue(body.data?.expectedAmount, order.total_amount)
       || String(body.data?.expectedCurrency ?? "").toUpperCase() !== String(order.currency ?? "").toUpperCase()) {
      return jsonResponse({ error: "El importe cambió. Volvé a revisar la venta antes de confirmar." }, 409);
    }
    const { data: prepared, error: prepareError } = await context.admin.rpc("begin_after_sales_refund", {
      p_actor: context.user.id, p_order: orderId, p_case: caseId || null,
    });
    // Una gestión simultánea se revisa sin revelar detalles internos de la base.
    if (prepareError?.message?.includes("after_sales_case_open")) return jsonResponse({ error: "Esta venta tiene un reclamo abierto. Revisalo antes de reembolsar." }, 409);
    if (prepareError || !prepared?.intent_id) return jsonResponse({ error: "No se pudo preparar la devolución; revisá las solicitudes abiertas." }, 409);
    if (prepared.status !== "prepared") return jsonResponse({ error: "Esta devolución ya está en proceso o necesita revisión." }, 409);
    const { data: intent, error: intentError } = await context.admin.from("after_sales_refund_intents")
      .select("id,payment_id,amount,currency,status").eq("id", prepared.intent_id).eq("seller_id", context.user.id).maybeSingle();
    if (intentError || !intent || intent.status !== "prepared" || intent.payment_id !== order.payment_id) {
      return jsonResponse({ error: "La devolución necesita revisión." }, 409);
    }
    const remote = await loadMercadoPago(context.admin, context.user.id, intent.payment_id);
    if (remote.error) return jsonResponse({ error: remote.error }, 502);
    const validation = validateFullRefundPayment({ order, payment: remote.payment, merchantOrder: remote.merchantOrder });
    if (!validation.ok || String(intent.currency).toUpperCase() !== String(order.currency).toUpperCase()
       || !sameMoneyValue(intent.amount, order.total_amount)) {
      return jsonResponse({ error: "El pago requiere revisión antes de poder devolverlo automáticamente." }, 409);
    }
    const { data: claimed, error: claimError } = await context.admin.rpc("claim_after_sales_refund", {
      p_actor: context.user.id, p_intent: intent.id,
    });
    if (claimError || claimed !== true) return jsonResponse({ error: "La devolución ya está en proceso o necesita revisión." }, 409);
    try {
      const response = await fetch(`${MP}/v1/payments/${remote.paymentId}/refunds`, {
        method: "POST", headers: { ...remote.headers, "X-Idempotency-Key": intent.id }, signal: AbortSignal.timeout(TIMEOUT),
      });
      if (!response.ok) {
        await context.admin.rpc("flag_after_sales_refund_review", { p_actor: context.user.id, p_intent: intent.id });
        return jsonResponse({ error: "Mercado Pago no confirmó la solicitud. La operación quedó para revisión." }, 502);
      }
    } catch {
      await context.admin.rpc("flag_after_sales_refund_review", { p_actor: context.user.id, p_intent: intent.id });
      return jsonResponse({ error: "No se pudo confirmar la respuesta. La operación quedó para revisión." }, 502);
    }
    return jsonResponse({ ok: true, status: "submitted" }, 202);
  } catch {
    return jsonResponse({ error: "No se pudo procesar la devolución. Revisá su estado antes de intentar nuevamente." }, 500);
  }
};
