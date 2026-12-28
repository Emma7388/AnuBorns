/* Revisión administrativa de posventa; nunca ejecuta reembolsos ni mueve stock. */
import { jsonResponse } from "../../../lib/apiResponse.js";
import { writeAdminAudit } from "../../../lib/adminAudit.js";
import { requireAdmin } from "../../../lib/adminAuth.js";
import { readJsonBody } from "../../../lib/serverRequest.js";
import { checkRateLimit } from "../../../lib/serverRateLimit.js";
import { getSupabaseAdmin } from "../../../lib/supabaseServer.js";
import { validateAfterSalesNote } from "../../../lib/afterSalesPolicy.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/* El acceso se comprueba en servidor incluso si el menú administrativo es visible. */
async function contextFor(request, max) {
  const rate = await checkRateLimit({ request, routeKey: "admin-after-sales", windowMs: 60_000, max });
  if (!rate.allowed) return { response: jsonResponse({ error: "Demasiadas solicitudes." }, 429) };
  const admin = getSupabaseAdmin();
  if (!admin) return { response: jsonResponse({ error: "Servicio no disponible." }, 503) };
  const access = await requireAdmin(admin, request);
  if (!access.ok) return { response: jsonResponse({ error: access.error }, access.status) };
  return { admin, user: access.user };
}

export const GET = async ({ request }) => {
  try {
    const context = await contextFor(request, 30);
    if (context.response) return context.response;
    const { data, error } = await context.admin.from("after_sales_cases")
      .select("id,order_id,order_item_id,kind,reason,quantity,status,resume_status,created_at,updated_at")
      .order("created_at", { ascending: false }).limit(200);
    if (error) return jsonResponse({ error: "No se pudieron cargar las gestiones." }, 503);
    const ids = (data ?? []).map((item) => item.id);
    const { data: events, error: eventError } = ids.length
      ? await context.admin.from("after_sales_events").select("case_id,event,note,created_at").in("case_id", ids).order("created_at", { ascending: true }).limit(1000)
      : { data: [], error: null };
    if (eventError) return jsonResponse({ error: "No se pudo cargar el historial." }, 503);
    const byCase = new Map();
    for (const event of events ?? []) { const list = byCase.get(event.case_id) ?? []; list.push(event); byCase.set(event.case_id, list); }
    return jsonResponse({ cases: (data ?? []).map((item) => ({ ...item, events: byCase.get(item.id) ?? [] })) });
  } catch {
    return jsonResponse({ error: "No se pudieron cargar las gestiones." }, 500);
  }
};

/* La nota se audita y se comparte con comprador y vendedor. */
export const POST = async ({ request }) => {
  try {
    const context = await contextFor(request, 20);
    if (context.response) return context.response;
    const body = await readJsonBody(request, { maxBytes: 5_000 });
    if (!body.ok) return jsonResponse({ error: body.error }, body.status);
    const caseId = String(body.data?.caseId ?? "").trim();
    const note = validateAfterSalesNote(body.data?.note);
    const resume = body.data?.resume;
    if (!UUID.test(caseId) || !note.ok || typeof resume !== "boolean") return jsonResponse({ error: note.error || "Revisión inválida." }, 400);
    const audit = {
      actorUserId: context.user.id, event: "after_sales_review_requested", action: resume ? "resume" : "note",
      reason: "Intervención de posventa", status: "requested", metadata: { case_id: caseId }, request,
    };
    const started = await writeAdminAudit(context.admin, audit);
    if (!started.ok) return jsonResponse({ error: "No se pudo iniciar la auditoría." }, 500);
    const { error } = await context.admin.rpc("admin_review_after_sale", {
      p_actor: context.user.id, p_case: caseId, p_note: note.value, p_resume: resume,
    });
    if (error) {
      await writeAdminAudit(context.admin, { ...audit, event: "after_sales_review_failed", status: "failed" });
      return jsonResponse({ error: "No se pudo guardar la revisión; verificá el estado del caso." }, 409);
    }
    const completed = await writeAdminAudit(context.admin, { ...audit, event: "after_sales_review_completed", status: "completed" });
    if (!completed.ok) return jsonResponse({ error: "La revisión se guardó, pero no se pudo confirmar la auditoría." }, 500);
    return jsonResponse({ ok: true });
  } catch {
    return jsonResponse({ error: "No se pudo guardar la revisión." }, 500);
  }
};
