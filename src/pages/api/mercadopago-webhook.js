/* API: webhook de Mercado Pago con validación de firma y actualización de órdenes. */
import { createHmac, timingSafeEqual } from "crypto";
import { getSupabaseAdmin } from "../../lib/supabaseServer.js";
import { createInitialSaleDispatches } from "../../lib/saleDispatches.js";
import {
  getInternalPaymentStatusFromMercadoPago,
  mergeMercadoPagoPaymentDetail,
} from "../../lib/paymentStatus.js";
import { isProductReservationConflictError } from "../../lib/atomicOrders.js";
import { safePaymentId, validateRefundPaymentEvidence } from "../../lib/afterSalesRefundValidation.js";
import { verifyRefundMerchantOrder } from "../../lib/refundEvidence.js";
import { recordOrderPaymentMovement } from "../../lib/paymentMovement.js";
import { readJsonBody } from "../../lib/serverRequest.js";
import { applyPublicationPayment } from "../../lib/publicationPayments.js";
import { applyAdvertisementPayment } from "../../lib/advertisementPayments.js";
import { applyAdvertisementOrder } from "../../lib/advertisementOrders.js";
import { decryptMercadoPagoToken } from "../../lib/mercadopagoTokenCrypto.js";

/* Tokens requeridos para consultar la API y validar firma. */
const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
const webhookSecret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
const MERCADOPAGO_REQUEST_TIMEOUT_MS = 8_000;
const WEBHOOK_SIGNATURE_MAX_SKEW_MS = 5 * 60 * 1_000;

if (!accessToken) {
  throw new Error("Missing MERCADOPAGO_ACCESS_TOKEN.");
}

if (!webhookSecret) {
  throw new Error("Missing MERCADOPAGO_WEBHOOK_SECRET.");
}

/* Mapeo de estados de MP a estados internos. */
/* Estados finales que no deberían re-procesarse. */
const terminalStatuses = new Set(["approved", "rejected", "cancelled", "refunded", "partially_refunded"]);

/* Garantiza que una orden aprobada tenga filas de despacho iniciales. */
const ensureApprovedOrderDispatches = async (supabaseAdmin, orderId) => {
  const dispatchResult = await createInitialSaleDispatches(supabaseAdmin, { orderId });
  if (!dispatchResult.ok) {
    console.error("[mp-webhook] Sale dispatch initialization failed", {
      orderId,
      error: dispatchResult.error,
    });
    return false;
  }
  return true;
};

const fetchMercadoPagoPayment = async (paymentId, tokens = []) => {
  const safePaymentId = String(paymentId ?? "").trim();
  const uniqueTokens = [
    ...new Set(tokens.map((token) => String(token ?? "").trim()).filter(Boolean)),
  ];

  for (const token of uniqueTokens) {
    try {
      const response = await fetch(`https://api.mercadopago.com/v1/payments/${safePaymentId}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(MERCADOPAGO_REQUEST_TIMEOUT_MS),
      });
      if (response.ok) {
        return { ok: true, payment: await response.json(), status: response.status };
      }
      const errorText = await response.text().catch(() => "");
      console.warn("[mp-webhook] Payment fetch attempt failed", {
        status: response.status,
        error: errorText.slice(0, 300),
      });
    } catch {
      console.warn("[mp-webhook] Payment fetch attempt timed out or failed");
    }
  }

  return { ok: false };
};

/* Obtiene el token OAuth del vendedor para consultar pagos marketplace. */
const getSellerAccessTokenForOrder = async (supabaseAdmin, orderId) => {
  const safeOrderId = String(orderId ?? "").trim();
  if (!safeOrderId) return "";

  const { data: orderItems, error: itemsError } = await supabaseAdmin
    .from("order_items")
    .select("product_id,seller_user_id")
    .eq("order_id", safeOrderId);

  if (itemsError) {
    console.error("[mp-webhook] Order items lookup failed", { orderId: safeOrderId, error: itemsError.message });
    return "";
  }

  const snapshotSellerIds = [...new Set((orderItems ?? []).map((item) => String(item?.seller_user_id ?? "").trim()).filter(Boolean))];
  if (snapshotSellerIds.length === 1) {
    const { data: account } = await supabaseAdmin.from("seller_mercadopago_accounts").select("access_token").eq("user_id", snapshotSellerIds[0]).maybeSingle();
    return decryptMercadoPagoToken(account?.access_token);
  }

  const productIds = [
    ...new Set((orderItems ?? []).map((item) => String(item?.product_id ?? "").trim()).filter(Boolean)),
  ];
  if (productIds.length === 0) return "";

  const { data: products, error: productsError } = await supabaseAdmin
    .from("products")
    .select("user_id")
    .in("id", productIds);

  if (productsError) {
    console.error("[mp-webhook] Products lookup failed", { orderId: safeOrderId, error: productsError.message });
    return "";
  }

  const sellerIds = [
    ...new Set((products ?? []).map((product) => String(product?.user_id ?? "").trim()).filter(Boolean)),
  ];
  if (sellerIds.length !== 1) return "";

  const { data: account, error: accountError } = await supabaseAdmin
    .from("seller_mercadopago_accounts")
    .select("access_token")
    .eq("user_id", sellerIds[0])
    .maybeSingle();

  if (accountError) {
    console.error("[mp-webhook] Seller MP account lookup failed", {
      orderId: safeOrderId,
      error: accountError.message,
    });
    return "";
  }

  return decryptMercadoPagoToken(account?.access_token);
};


/* Parsea el header x-signature en { ts, v1 }. */
const parseSignatureHeader = (header) => {
  if (!header) return null;
  const parts = header.split(",").map((value) => value.trim());
  const data = {};
  for (const part of parts) {
    const [key, value] = part.split("=");
    if (key && value) data[key.trim()] = value.trim();
  }
  if (!data.ts || !data.v1) return null;
  return { ts: data.ts, v1: data.v1 };
};

/* Normaliza ids para la validación de firma. */
const normalizeId = (value) => (value ?? "").toString().toLowerCase();

/* Convierte timestamps en segundos o ms a ms. */
const toTimestampMs = (ts) => {
  const numeric = Number(ts);
  if (!Number.isFinite(numeric)) return null;
  return ts.length <= 10 ? numeric * 1000 : numeric;
};

/* Verifica la firma del webhook usando HMAC SHA-256. */
const verifySignature = (signatureHeader, requestId, dataId) => {
  const signature = parseSignatureHeader(signatureHeader);
  if (!signature || !requestId || !dataId) return false;

  const tsMs = toTimestampMs(signature.ts);
  if (!tsMs) return false;

  const now = Date.now();
  if (Math.abs(now - tsMs) > WEBHOOK_SIGNATURE_MAX_SKEW_MS) return false;

  const manifest = `id:${normalizeId(dataId)};request-id:${requestId};ts:${signature.ts};`;
  const expected = createHmac("sha256", webhookSecret).update(manifest).digest("hex");

  try {
    return timingSafeEqual(Buffer.from(expected), Buffer.from(signature.v1));
  } catch {
    return false;
  }
};

export const POST = async ({ request }) => {
  try {
    /* Cliente Supabase admin disponible. */
    const supabaseAdmin = getSupabaseAdmin();
    if (!supabaseAdmin) {
      return new Response("Service unavailable", { status: 503 });
    }
    /* Se aceptan query params o body según formato de MP. */
    const url = new URL(request.url);
    const queryTopic = url.searchParams.get("topic") || url.searchParams.get("type");
    const queryId = url.searchParams.get("id");
    const queryDataId = url.searchParams.get("data.id") || url.searchParams.get("data_id");
    const queryOrderId = url.searchParams.get("order_id");

    const body = await readJsonBody(request, { maxBytes: 16_000, emptyValue: {} });
    if (!body.ok) {
      console.warn("[mp-webhook] Invalid payload", { status: body.status });
      return new Response("Invalid payload", { status: body.status });
    }
    const payload = body.data && typeof body.data === "object" ? body.data : {};

    const bodyType = payload?.type || payload?.topic;
    const bodyId = payload?.data?.id || payload?.id;

    const topic = (queryTopic || bodyType || "payment").toString();
    // Se consulta exactamente el identificador cubierto por la firma.
    const paymentId = (queryDataId || bodyId || queryId || "").toString();

    const signatureHeader = request.headers.get("x-signature");
    const requestId = request.headers.get("x-request-id");
    const dataIdForSignature = queryDataId || bodyId || paymentId;

    /* Verificación de firma para seguridad del webhook. */
    if (!verifySignature(signatureHeader, requestId, dataIdForSignature)) {
      console.warn("[mp-webhook] Invalid signature", {
        topic,
        paymentId: paymentId ? paymentId.slice(0, 8) : "missing",
      });
      return new Response("Invalid signature", { status: 401 });
    }

    if (!paymentId) {
      console.warn("[mp-webhook] Missing payment id");
      return new Response("Missing payment id", { status: 400 });
    }

    // Orders de publicidad usa otra API y conserva la validación de firma común.
    if (topic === "order" || topic === "orders_v2") {
      const verifiedOrderId = String(dataIdForSignature);
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(verifiedOrderId)) return new Response("Invalid order id", { status: 400 });
      try {
        const response = await fetch(`https://api.mercadopago.com/v1/orders/${encodeURIComponent(verifiedOrderId)}`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(MERCADOPAGO_REQUEST_TIMEOUT_MS) });
        if (!response.ok) return new Response("Order fetch error", { status: 502 });
        const order = await response.json();
        // No confiar en el ID del cuerpo ni reconocer una orden distinta a la consultada.
        if (String(order?.id ?? "") !== verifiedOrderId) return new Response("Order mismatch", { status: 502 });
        const result = await applyAdvertisementOrder(supabaseAdmin, order, { confirmedByWebhook: true });
        if (!result.handled) return new Response("Ignored", { status: 200 });
        return new Response(result.ok ? "OK" : "Order update pending", { status: result.ok ? 200 : 503 });
      } catch { return new Response("Order fetch error", { status: 502 }); }
    }
    if (topic !== "payment") {
      return new Response("Ignored", { status: 200 });
    }

    // Los identificadores de pagos son decimales; no construir rutas con otro formato.
    if (!safePaymentId(paymentId)) return new Response("Invalid payment id", { status: 400 });

    /* Consulta la API de MP para obtener el pago completo. */
    const sellerAccessToken = await getSellerAccessTokenForOrder(supabaseAdmin, queryOrderId);
    const paymentResult = await fetchMercadoPagoPayment(paymentId, [sellerAccessToken, accessToken]);
    if (!paymentResult.ok) {
      console.error("[mp-webhook] Payment fetch error");
      return new Response("Payment fetch error", { status: 502 });
    }

    const paymentData = paymentResult.payment;
    // Una respuesta distinta al ID firmado no puede actualizar ninguna operación.
    if (!safePaymentId(paymentId) || safePaymentId(paymentData?.id) !== paymentId) {
      return new Response("Payment identity mismatch", { status: 502 });
    }
    const externalReference = paymentData?.external_reference;
    const paymentStatus = paymentData?.status;
    const paidAmount = Number(paymentData?.transaction_amount ?? 0);
    const currencyId = String(paymentData?.currency_id ?? "").toUpperCase();

    const publicationPayment = await applyPublicationPayment(supabaseAdmin, paymentData);
    if (publicationPayment.handled) {
      if (!publicationPayment.ok) {
        console.error("[mp-webhook] Publication payment update failed", { error: publicationPayment.error });
        return new Response("Publication update failed", { status: publicationPayment.status ?? 500 });
      }
      return new Response("OK", { status: 200 });
    }

    // La publicidad se cobra a la cuenta de plataforma y exige revisión humana
    // antes de aparecer en Nuestras firmas.
    const advertisementPayment = await applyAdvertisementPayment(supabaseAdmin, paymentData);
    if (advertisementPayment.handled) {
      if (!advertisementPayment.ok) {
        console.error("[mp-webhook] Advertisement payment update failed", { error: advertisementPayment.error });
        return new Response("Advertisement update failed", { status: advertisementPayment.status ?? 500 });
      }
      return new Response("OK", { status: 200 });
    }

    /* Referencia externa debe mapear a una orden local. */
    if (!externalReference) {
      console.error("[mp-webhook] Missing external_reference");
      return new Response("Missing external_reference", { status: 400 });
    }

    const { data: order, error: orderError } = await supabaseAdmin
      .from("orders")
      .select("id, user_id, status, total_amount, currency, payment_id, payment_status, payment_detail, preference_id")
      .eq("id", externalReference)
      .maybeSingle();

    if (orderError || !order) {
      console.error("[mp-webhook] Order not found", { orderId: externalReference });
      return new Response("Order not found", { status: 404 });
    }

    // Un reembolso total requiere el pago original y el importe devuelto completo.
    if (getInternalPaymentStatusFromMercadoPago(paymentData) === 'refunded'
        && String(paymentStatus ?? '').toLowerCase() === 'refunded'
        && (!validateRefundPaymentEvidence({ order, payment: paymentData })
          || !(await verifyRefundMerchantOrder({ order, payment: paymentData, tokens: [sellerAccessToken, accessToken], fetchImpl: fetch })))) {
      return new Response("Refund requires review", { status: 503 });
    }

    /* Verifica consistencia de monto y moneda para evitar fraude. */
    const expectedAmount = Number(order.total_amount ?? 0);
    const amountMatches = Number.isFinite(paidAmount) && Math.abs(paidAmount - expectedAmount) < 0.01;
    const currencyMatches = !order.currency || currencyId === String(order.currency).toUpperCase();

    if (!amountMatches || !currencyMatches) {
      const reason = !amountMatches ? "amount_mismatch" : "currency_mismatch";
      const { error: rejectUpdateError } = await supabaseAdmin
        .from("orders")
        .update({
          status: "rejected",
          payment_status: paymentStatus,
          payment_id: paymentId,
          payment_detail: reason,
        })
        .eq("id", order.id);
      if (rejectUpdateError) {
        console.error("[mp-webhook] Order rejection update failed", {
          orderId: order.id,
          error: rejectUpdateError.message,
        });
        return new Response("Order update failed", { status: 500 });
      }
      await recordOrderPaymentMovement(supabaseAdmin, {
        order,
        orderId: order.id,
        source: "mercadopago-webhook",
        nextStatus: "rejected",
        paymentStatus,
        paymentId,
        paymentDetail: reason,
        paymentData,
      });

      console.warn("[mp-webhook] Payment mismatch", {
        orderId: order.id,
        expectedAmount,
        paidAmount,
        orderCurrency: order.currency,
        currencyId,
      });

      return new Response("Payment mismatch", { status: 200 });
    }

    /* Estado traducido a la semántica interna. */
    const mappedStatus = getInternalPaymentStatusFromMercadoPago(paymentData) || "pending";

    /* Evita doble procesamiento si ya está finalizado. */
    if (terminalStatuses.has(order.status)) {
      const isRecoveringAbandonedPayment =
        order.status === "cancelled" &&
        order.payment_detail === "checkout_abandoned" &&
        mappedStatus === "approved";
      if (isRecoveringAbandonedPayment) {
        // Permite recuperar una preferencia abandonada si MP aprueba el pago tarde.
      } else if (
        ["approved", "partially_refunded", "refund_pending"].includes(order.status) &&
        ["partially_refunded", "refund_pending", "refunded"].includes(mappedStatus)
      ) {
        // Permite actualizar contracargos y reembolsos aunque la orden esté finalizada.
      } else {
        if (order.status === "approved" && mappedStatus === "approved") {
          const dispatchesOk = await ensureApprovedOrderDispatches(supabaseAdmin, order.id);
          if (!dispatchesOk) return new Response("Sale dispatch initialization failed", { status: 500 });
        }
        return new Response("Already processed", { status: 200 });
      }
    }

    if (order.payment_id && order.payment_id === paymentId && order.status === mappedStatus) {
      if (mappedStatus === "approved") {
        const dispatchesOk = await ensureApprovedOrderDispatches(supabaseAdmin, order.id);
        if (!dispatchesOk) return new Response("Sale dispatch initialization failed", { status: 500 });
      }
      return new Response("Idempotent", { status: 200 });
    }

    let hasProductConflict = false;
    let productConflictCount = 0;
    // La reserva ya se hizo al crear la orden. Si una aprobación llega tarde,
    // el trigger transaccional intenta reservar nuevamente y decide con row lock.

    const paymentDetail = mergeMercadoPagoPaymentDetail(
      order.payment_detail,
      paymentData?.status_detail,
      paymentData,
    );
    if (!hasProductConflict) {
      /* El trigger de Postgres rechaza atómicamente una reserva competidora. */
      const { error: updateError } = await supabaseAdmin
        .from("orders")
        .update({
          status: mappedStatus,
          payment_status: paymentStatus,
          payment_id: paymentId,
          payment_detail: paymentDetail,
        })
        .eq("id", order.id);

      if (updateError && mappedStatus === "approved" && isProductReservationConflictError(updateError)) {
        hasProductConflict = true;
        productConflictCount = Math.max(productConflictCount, 1);
      } else if (updateError) {
        console.error("[mp-webhook] Order update failed", {
          orderId: order.id,
          status: mappedStatus,
          error: updateError.message,
        });
        return new Response("Order update failed", { status: 500 });
      }
    }

    if (hasProductConflict) {
      const { error: conflictUpdateError } = await supabaseAdmin
        .from("orders")
        .update({
          status: "rejected",
          payment_status: paymentStatus,
          payment_id: paymentId,
          payment_detail: "product_already_sold",
        })
        .eq("id", order.id);
      if (conflictUpdateError) {
        console.error("[mp-webhook] Product conflict update failed", {
          orderId: order.id,
          error: conflictUpdateError.message,
        });
        return new Response("Order update failed", { status: 500 });
      }
      await recordOrderPaymentMovement(supabaseAdmin, {
        order,
        orderId: order.id,
        source: "mercadopago-webhook",
        nextStatus: "rejected",
        paymentStatus,
        paymentId,
        paymentDetail: "product_already_sold",
        paymentData,
      });

      console.warn("[mp-webhook] Approved payment rejected because product was already reserved", {
        orderId: order.id,
        conflicts: productConflictCount,
      });
      return new Response("Product already sold", { status: 200 });
    }

    await recordOrderPaymentMovement(supabaseAdmin, {
      order,
      orderId: order.id,
      source: "mercadopago-webhook",
      nextStatus: mappedStatus,
      paymentStatus,
      paymentId,
      paymentDetail,
      paymentData,
    });

    if (mappedStatus === "approved") {
      const dispatchesOk = await ensureApprovedOrderDispatches(supabaseAdmin, order.id);
      if (!dispatchesOk) return new Response("Sale dispatch initialization failed", { status: 500 });
    }

    console.info("[mp-webhook] Order updated", {
      orderId: order.id,
      status: mappedStatus,
      paymentId: paymentId ? paymentId.slice(0, 8) : "unknown",
    });

    return new Response("OK", { status: 200 });
  } catch (error) {
    console.error("[mp-webhook] Unhandled error", error);
    return new Response("Webhook error", { status: 500 });
  }
};

/* Permite validar el endpoint por GET si MP lo solicita. */
export const GET = POST;
