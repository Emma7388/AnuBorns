/* API privada: actualiza el material de una publicidad propia sin aceptar estados sensibles. */
import { jsonResponse } from "../../../lib/apiResponse.js";
import { isArchiveColumnUnavailable } from "../../../lib/advertisementArchive.js";
import { sanitizeAdvertisementInput } from "../../../lib/advertisementInput.js";
import { getOwnedAdvertisementImagePath } from "../../../lib/advertisementImages.js";
import { readJsonBody } from "../../../lib/serverRequest.js";
import { checkRateLimit } from "../../../lib/serverRateLimit.js";
import { getAuthenticatedUser } from "../../../lib/serverAuth.js";
import { getSupabaseAdmin } from "../../../lib/supabaseServer.js";

export const PATCH = async ({ request, params }) => {
  const rate = await checkRateLimit({ request, routeKey: "advertisements-update", windowMs: 60_000, max: 20 });
  if (!rate.allowed) return jsonResponse({ error: "Demasiadas solicitudes." }, 429);
  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) return jsonResponse({ error: "Servicio no disponible." }, 503);
  const auth = await getAuthenticatedUser(supabaseAdmin, request);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  const fetchCurrent = (withArchive) => supabaseAdmin.from("advertisements").select(withArchive ? "id,status,image_url,archived_at" : "id,status,image_url")
    .eq("id", params.id).eq("user_id", auth.user.id).maybeSingle();
  let archiveAvailable = true;
  let { data: current, error: currentError } = await fetchCurrent(true);
  if (isArchiveColumnUnavailable(currentError)) { archiveAvailable = false; ({ data: current, error: currentError } = await fetchCurrent(false)); }
  if (currentError) return jsonResponse({ error: "No se pudo consultar la publicidad." }, 503);
  if (!current) return jsonResponse({ error: "Publicidad no encontrada." }, 404);
  if (current.archived_at) return jsonResponse({ error: "La publicidad ya fue retirada." }, 409);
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
  const { data, error } = await update.select("id,brand_name,image_url,link_to_catalog,status,starts_at,expires_at,review_note,created_at,updated_at").single();
  return error ? jsonResponse({ error: "No se pudo actualizar la publicidad." }, 500) : jsonResponse({ advertisement: data });
};


// Retiro lógico: conserva comprobantes y no cancela pagos externos.
export const DELETE = async ({ request, params }) => {
  const rate = await checkRateLimit({ request, routeKey: "advertisements-archive", windowMs: 60_000, max: 20 });
  if (!rate.allowed) return jsonResponse({ error: "Demasiadas solicitudes." }, 429);
  const admin = getSupabaseAdmin();
  if (!admin) return jsonResponse({ error: "Servicio no disponible." }, 503);
  const auth = await getAuthenticatedUser(admin, request);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(params.id ?? ""))) return jsonResponse({ error: "Publicidad no encontrada." }, 404);
  const { data, error } = await admin.rpc("archive_advertisement", { p_ad_id: params.id, p_user_id: auth.user.id });
  if (error) return jsonResponse({ error: String(error.message ?? "").includes("advertisement_not_found") ? "Publicidad no encontrada." : "No se pudo retirar la publicidad." }, String(error.message ?? "").includes("advertisement_not_found") ? 404 : 503);
  return jsonResponse({ advertisement: data });
};
