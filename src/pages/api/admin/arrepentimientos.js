/* Bandeja reservada al administrador; no revela solicitudes al público. */
import { jsonResponse } from '../../../lib/apiResponse.js';
import { requireAdmin } from '../../../lib/adminAuth.js';
import { getSupabaseAdmin } from '../../../lib/supabaseServer.js';
import { checkRateLimit } from '../../../lib/serverRateLimit.js';
import { readJsonBody } from '../../../lib/serverRequest.js';
import { writeAdminAudit } from '../../../lib/adminAudit.js';

export const GET = async ({ request }) => {
  try {
    const rate = await checkRateLimit({ request, routeKey: 'admin-withdrawals', windowMs: 60000, max: 30 });
    if (!rate.allowed) return jsonResponse({ error: 'Demasiadas solicitudes.' }, 429);
    const admin = getSupabaseAdmin();
    if (!admin) return jsonResponse({ error: 'Servicio no disponible.' }, 503);
    const access = await requireAdmin(admin, request);
    if (!access.ok) return jsonResponse({ error: access.error }, access.status);
    const { data, error } = await admin.from('public_withdrawal_requests')
      .select('id,contact_email,purchase_reference,detail,request_kind,status,created_at')
      .in('status', ['new', 'reviewed']).order('status', { ascending: true }).order('created_at', { ascending: true }).limit(200);
    if (error) return jsonResponse({ error: 'No se pudieron cargar los arrepentimientos.' }, 503);
    return jsonResponse({ requests: data ?? [] });
  } catch {
    return jsonResponse({ error: 'No se pudieron cargar los arrepentimientos.' }, 500);
  }
};

/* La marca de revisión no significa que se haya procesado un reembolso. */
export const POST = async ({ request }) => {
  try {
    const rate = await checkRateLimit({ request, routeKey: 'admin-withdrawal-review', windowMs: 60000, max: 30 });
    if (!rate.allowed) return jsonResponse({ error: 'Demasiadas solicitudes.' }, 429);
    const admin = getSupabaseAdmin();
    if (!admin) return jsonResponse({ error: 'Servicio no disponible.' }, 503);
    const access = await requireAdmin(admin, request);
    if (!access.ok) return jsonResponse({ error: access.error }, access.status);
    const body = await readJsonBody(request, { maxBytes: 1000 });
    const id = String(body.data?.id ?? '');
    if (!body.ok || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return jsonResponse({ error: 'Solicitud inválida.' }, 400);
    const audit = await writeAdminAudit(admin, { actorUserId: access.user.id, event: 'public_withdrawal_review', action: 'mark_reviewed', reason: 'Revisión administrativa', status: 'requested', metadata: { request_id: id }, request });
    if (!audit.ok) return jsonResponse({ error: 'No se pudo auditar la revisión.' }, 503);
    const { data, error } = await admin.from('public_withdrawal_requests').update({ status: 'reviewed' }).eq('id', id).eq('status', 'new').select('id').maybeSingle();
    if (error || !data) return jsonResponse({ error: 'No se pudo actualizar la solicitud.' }, 409);
    return jsonResponse({ ok: true });
  } catch { return jsonResponse({ error: 'No se pudo actualizar la solicitud.' }, 500); }
};
