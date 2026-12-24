/* API privada: actualiza el material de una publicidad propia sin aceptar estados sensibles. */
import { jsonResponse } from "../../../lib/apiResponse.js";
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
  const { data: current } = await supabaseAdmin.from("advertisements").select("id,status,image_url")
    .eq("id", params.id).eq("user_id", auth.user.id).maybeSingle();
  if (!current) return jsonResponse({ error: "Publicidad no encontrada." }, 404);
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
  const { data, error } = await supabaseAdmin.from("advertisements").update(parsed.data)
    .eq("id", current.id).eq("user_id", auth.user.id).eq("status", current.status)
    .select("id,brand_name,image_url,link_to_catalog,status,starts_at,expires_at,review_note,created_at,updated_at").single();
  return error ? jsonResponse({ error: "No se pudo actualizar la publicidad." }, 500) : jsonResponse({ advertisement: data });
};

