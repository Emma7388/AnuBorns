/* API privada: crea y lista las publicidades del usuario autenticado. */
import { jsonResponse } from "../../lib/apiResponse.js";
import { isArchiveColumnUnavailable } from "../../lib/advertisementArchive.js";
import { sanitizeAdvertisementInput } from "../../lib/advertisementInput.js";
import { readJsonBody } from "../../lib/serverRequest.js";
import { checkRateLimit } from "../../lib/serverRateLimit.js";
import { getAuthenticatedUser } from "../../lib/serverAuth.js";
import { getSupabaseAdmin } from "../../lib/supabaseServer.js";

const ownAdvertisements = async (supabaseAdmin, userId) => {
  const fields = "id,brand_name,image_url,link_to_catalog,status,starts_at,expires_at,review_note,created_at,updated_at";
  const fetchAds = (withArchive, withRetirement = false) => supabaseAdmin.from("advertisements").select((withArchive ? fields + ",archived_at" : fields) + (withRetirement ? ",retirement_started_at" : ""))
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(100);
  let archiveAvailable = true;
  let { data: advertisements, error } = await fetchAds(true, true);
  // La entrega puede desplegarse antes de instalar la nueva migración.
  if (String(error?.code ?? "") === "42703" && /retirement_started_at/i.test(String(error?.message ?? ""))) ({ data: advertisements, error } = await fetchAds(true));
  if (isArchiveColumnUnavailable(error)) { archiveAvailable = false; ({ data: advertisements, error } = await fetchAds(false)); }
  if (error) return { error };
  const ids = (advertisements ?? []).map((item) => item.id);
  if (ids.length === 0) return { advertisements: [], archiveAvailable };
  const { data: payments, error: paymentsError } = await supabaseAdmin.from("advertisement_payments")
    .select("id,advertisement_id,amount,currency,status,payment_status,payment_id,approved_at,created_at")
    .eq("user_id", userId).in("advertisement_id", ids).order("created_at", { ascending: false }).limit(300);
  if (paymentsError) return { error: paymentsError };
  const paymentsByAdvertisement = new Map();
  for (const payment of payments ?? []) {
    const rows = paymentsByAdvertisement.get(payment.advertisement_id) ?? [];
    rows.push(payment);
    paymentsByAdvertisement.set(payment.advertisement_id, rows);
  }
  const now = Date.now();
  return { archiveAvailable, advertisements: (advertisements ?? []).map((item) => ({
    ...item,
    // El vencimiento no depende de que el usuario vuelva a abrir la página.
    status: item.status === "approved" && Date.parse(item.expires_at ?? "") <= now ? "expired" : item.status,
    payments: paymentsByAdvertisement.get(item.id) ?? [],
  })) };
};

export const GET = async ({ request }) => {
  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) return jsonResponse({ error: "Servicio no disponible." }, 503);
  const auth = await getAuthenticatedUser(supabaseAdmin, request);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  const result = await ownAdvertisements(supabaseAdmin, auth.user.id);
  return result.error
    ? jsonResponse({ error: "No se pudieron cargar tus publicidades." }, 500)
    : jsonResponse({ ...result, retirementEnabled: process.env.ADVERTISEMENT_ORDERS_ENABLED === "true" });
};

export const POST = async ({ request }) => {
  const rate = await checkRateLimit({ request, routeKey: "advertisements-create", windowMs: 60_000, max: 10 });
  if (!rate.allowed) return jsonResponse({ error: "Demasiadas solicitudes." }, 429);
  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) return jsonResponse({ error: "Servicio no disponible." }, 503);
  const auth = await getAuthenticatedUser(supabaseAdmin, request);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  const body = await readJsonBody(request, { maxBytes: 5_000 });
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const parsed = sanitizeAdvertisementInput(body.data);
  if (!parsed.ok) return jsonResponse({ error: parsed.errors[0] }, 400);
  const { data, error } = await supabaseAdmin.from("advertisements").insert({
    ...parsed.data,
    user_id: auth.user.id,
    status: "draft",
  }).select("id,brand_name,image_url,link_to_catalog,status,starts_at,expires_at,review_note,created_at").single();
  return error ? jsonResponse({ error: "No se pudo crear el borrador de publicidad." }, 500) : jsonResponse({ advertisement: data }, 201);
};

