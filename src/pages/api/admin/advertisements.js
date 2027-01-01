/* Administración de publicidad: listado y revisión explícita, siempre auditada. */
import { jsonResponse } from "../../../lib/apiResponse.js";
import { isArchiveColumnUnavailable } from "../../../lib/advertisementArchive.js";
import { writeAdminAudit } from "../../../lib/adminAudit.js";
import { requireAdmin } from "../../../lib/adminAuth.js";
import { readJsonBody } from "../../../lib/serverRequest.js";
import { checkRateLimit } from "../../../lib/serverRateLimit.js";
import { getSupabaseAdmin } from "../../../lib/supabaseServer.js";
import { ADVERTISING_PAGE_SIZE, applyAdvertisingPage, parseAdvertisingPage } from "../../../lib/adminAdvertisingPagination.js";

const ADVERTISEMENT_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const cleanReason = (value) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);

export const GET = async ({ request }) => {
  const rate = await checkRateLimit({ request, routeKey: "admin-advertisements", windowMs: 60_000, max: 30 });
  if (!rate.allowed) return jsonResponse({ error: "Demasiadas solicitudes." }, 429);
  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) return jsonResponse({ error: "Servicio no disponible." }, 503);
  const admin = await requireAdmin(supabaseAdmin, request);
  if (!admin.ok) return jsonResponse({ error: admin.error }, admin.status);
  // La paginación y los filtros se aplican en la base, no sobre un recorte local.
  const params = new URL(request.url).searchParams;
  const paging = parseAdvertisingPage(params);
  if (!paging) return jsonResponse({ error: "Filtro o página inválidos." }, 400);
  const { page } = paging;
  const nowIso = new Date().toISOString();
  const fields = "id,user_id,brand_name,image_url,link_to_catalog,status,starts_at,expires_at,review_note,created_at,updated_at";
  const fetchAds = (withArchive) => {
    if (!withArchive && paging.status === "retired") return Promise.resolve({ data: [], error: null });
    const query = supabaseAdmin.from("advertisements").select(withArchive ? fields + ",archived_at" : fields);
    return applyAdvertisingPage(query, paging, withArchive, nowIso);
  };
  let { data: advertisements, error } = await fetchAds(true);
  if (isArchiveColumnUnavailable(error)) ({ data: advertisements, error } = await fetchAds(false));
  if (error) return jsonResponse({ error: "No se pudieron cargar las publicidades." }, 500);
  const hasNext = advertisements.length > ADVERTISING_PAGE_SIZE;
  advertisements = advertisements.slice(0, ADVERTISING_PAGE_SIZE);
  const ids = (advertisements ?? []).map((item) => item.id);
  const { data: payments, error: paymentsError } = ids.length
    ? await supabaseAdmin.from("advertisement_payments").select("id,advertisement_id,amount,currency,status,payment_status,payment_id,approved_at,created_at")
      .in("advertisement_id", ids).order("created_at", { ascending: false }).limit(500)
    : { data: [], error: null };
  if (paymentsError) return jsonResponse({ error: "No se pudieron cargar los comprobantes." }, 500);
  const paymentsByAdvertisement = new Map();
  for (const payment of payments ?? []) {
    const list = paymentsByAdvertisement.get(payment.advertisement_id) ?? [];
    list.push(payment);
    paymentsByAdvertisement.set(payment.advertisement_id, list);
  }
  const now = Date.now();
  return jsonResponse({ page, hasNext, paymentsMayBeIncomplete: (payments ?? []).length >= 500, advertisements: (advertisements ?? []).map((item) => ({
    ...item,
    status: item.status === "approved" && Date.parse(item.expires_at ?? "") <= now ? "expired" : item.status,
    payments: paymentsByAdvertisement.get(item.id) ?? [],
  })) });
};

export const POST = async ({ request }) => {
  const rate = await checkRateLimit({ request, routeKey: "admin-advertisements-review", windowMs: 60_000, max: 20 });
  if (!rate.allowed) return jsonResponse({ error: "Demasiadas solicitudes." }, 429);
  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) return jsonResponse({ error: "Servicio no disponible." }, 503);
  const admin = await requireAdmin(supabaseAdmin, request);
  if (!admin.ok) return jsonResponse({ error: admin.error }, admin.status);
  const body = await readJsonBody(request, { maxBytes: 5_000 });
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const advertisementId = String(body.data?.advertisement_id ?? "").trim();
  const action = String(body.data?.action ?? "").trim();
  const reason = cleanReason(body.data?.reason);
  if (!advertisementId || !["approve", "reject"].includes(action)) return jsonResponse({ error: "Acción de revisión inválida." }, 400);
  if (action === "reject" && reason.length < 4) return jsonResponse({ error: "Indicá un motivo para el rechazo." }, 400);
  const fetchAd = (withArchive, withRetirement = false) => supabaseAdmin.from("advertisements")
    .select((withArchive ? "id,user_id,image_url,status,brand_name,current_payment_id,archived_at" : "id,user_id,image_url,status,brand_name,current_payment_id") + (withRetirement ? ",retirement_started_at" : ""))
    .eq("id", advertisementId).maybeSingle();
  let archiveAvailable = true;
  let retirementAvailable = true;
  let { data: advertisement, error: adError } = await fetchAd(true, true);
  if (String(adError?.code ?? "") === "42703" && /retirement_started_at/i.test(String(adError?.message ?? ""))) { retirementAvailable = false; ({ data: advertisement, error: adError } = await fetchAd(true)); }
  if (isArchiveColumnUnavailable(adError)) { archiveAvailable = false; retirementAvailable = false; ({ data: advertisement, error: adError } = await fetchAd(false)); }
  if (adError) return jsonResponse({ error: "No se pudo consultar la publicidad." }, 503);
  if (!advertisement) return jsonResponse({ error: "Publicidad no encontrada." }, 404);
  if (advertisement.archived_at) return jsonResponse({ error: "La publicidad fue retirada por su titular." }, 409);
  if (advertisement.retirement_started_at) return jsonResponse({ error: "La publicidad está en proceso de retiro." }, 409);
  if (advertisement.status !== "pending_review") return jsonResponse({ error: "La publicidad no está pendiente de revisión." }, 409);
  const { data: approvedPayment } = await supabaseAdmin.from("advertisement_payments")
    .select("id").eq("id", advertisement.current_payment_id).eq("advertisement_id", advertisement.id).eq("status", "approved").maybeSingle();
  if (!approvedPayment?.id || !advertisement.image_url) return jsonResponse({ error: "Falta un pago acreditado o la imagen para revisar." }, 409);
  const now = new Date();
  const update = action === "approve"
    ? { status: "approved", starts_at: now.toISOString(), expires_at: new Date(now.getTime() + ADVERTISEMENT_DURATION_MS).toISOString(), reviewed_at: now.toISOString(), reviewed_by: admin.user.id, review_note: reason || null }
    : { status: "rejected", reviewed_at: now.toISOString(), reviewed_by: admin.user.id, review_note: reason };
  const auditBase = {
    actorUserId: admin.user.id,
    event: "advertisement_review_requested",
    targetUserId: advertisement.user_id,
    action: action === "approve" ? "approve_advertisement" : "reject_advertisement",
    reason,
    status: "requested",
    metadata: { advertisement_id: advertisement.id, brand_name: advertisement.brand_name },
    request,
  };
  // La aprobaciÃ³n/rechazo nunca se ejecuta si no puede iniciarse la auditorÃ­a.
  const requestedAudit = await writeAdminAudit(supabaseAdmin, auditBase);
  if (!requestedAudit.ok) return jsonResponse({ error: "No se pudo iniciar la auditorÃ­a de la revisiÃ³n." }, 500);
  // Si un reembolso cambia el estado durante la revisión, no aprobar datos viejos.
  let updateQuery = supabaseAdmin.from("advertisements").update(update).eq("id", advertisement.id)
    .eq("status", "pending_review").eq("current_payment_id", approvedPayment.id);
  if (archiveAvailable) updateQuery = updateQuery.is("archived_at", null);
  if (retirementAvailable) updateQuery = updateQuery.is("retirement_started_at", null);
  const { data, error } = await updateQuery.select("id,status,starts_at,expires_at,review_note").maybeSingle();
  if (error || !data) {
    await writeAdminAudit(supabaseAdmin, { ...auditBase, event: "advertisement_review_failed", status: "failed" });
    return jsonResponse({ error: "No se pudo guardar la revisión." }, 500);
  }
  const audit = await writeAdminAudit(supabaseAdmin, {
    ...auditBase,
    event: "advertisement_review_completed",
    status: data.status,
  });
  if (!audit.ok) return jsonResponse({ error: "La revisión se guardó, pero falló su confirmación de auditoría. Revisá audit_logs." }, 500);
  return jsonResponse({ advertisement: data });
};

