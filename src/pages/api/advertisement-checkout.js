/* Crea el cobro directo de $5.000 para una publicidad; no usa OAuth del vendedor. */
import { MercadoPagoConfig, Preference } from "mercadopago";
import { jsonResponse } from "../../lib/apiResponse.js";
import { ADVERTISEMENT_MONTHLY_PRICE, ADVERTISEMENT_REFERENCE_PREFIX } from "../../lib/advertisementPayments.js";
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
  if (["awaiting_payment", "paid_pending_material", "pending_review", "approved"].includes(advertisementStatus)) {
    return jsonResponse({ error: "Esta publicidad ya tiene un ciclo de pago o revisión en curso." }, 409);
  }

  const { data: pending } = await supabaseAdmin.from("advertisement_payments")
    .select("id,init_point,created_at").eq("advertisement_id", advertisement.id).eq("user_id", auth.user.id)
    .eq("status", "pending").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const pendingAge = pending?.created_at ? Date.now() - Date.parse(pending.created_at) : Number.POSITIVE_INFINITY;
  if (pending?.init_point && pendingAge < 24 * 60 * 60 * 1000) {
    return jsonResponse({ init_point: pending.init_point, payment_record_id: pending.id, reused: true });
  }
  if (pending?.id) {
    await supabaseAdmin.from("advertisement_payments").update({ status: "cancelled", payment_detail: "stale_preference" })
      .eq("id", pending.id).eq("user_id", auth.user.id);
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
    await supabaseAdmin.from("advertisement_payments").update({ preference_id: String(response.id), init_point: String(response.init_point) })
      .eq("id", payment.id);
    await supabaseAdmin.from("advertisements").update({ status: "awaiting_payment" })
      .eq("id", advertisement.id).eq("user_id", auth.user.id);
    return jsonResponse({ init_point: response.init_point, payment_record_id: payment.id });
  } catch (error) {
    await supabaseAdmin.from("advertisement_payments").update({ status: "cancelled", payment_detail: "preference_create_failed" })
      .eq("id", payment.id);
    console.error("[advertisement-checkout] Preference failed", error);
    return jsonResponse({ error: "No se pudo crear el pago de publicidad." }, 502);
  }
};

