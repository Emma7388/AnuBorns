/* Recibe solicitudes de un usuario autenticado; no ejecuta bajas ni reembolsos. */
import { jsonResponse } from '../../lib/apiResponse.js';
import { readJsonBody } from '../../lib/serverRequest.js';
import { checkRateLimit } from '../../lib/serverRateLimit.js';
import { getAuthenticatedUser } from '../../lib/serverAuth.js';
import { getSupabaseAdmin } from '../../lib/supabaseServer.js';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function context(request) {
  const rate = await checkRateLimit({ request, routeKey: 'service-cancellation', windowMs: 60000, max: 20 });
  if (!rate.allowed) return { response: jsonResponse({ error: 'Demasiadas solicitudes. Intentá más tarde.' },429) };
  const admin = getSupabaseAdmin(); if (!admin) return { response: jsonResponse({ error: 'Servicio no disponible.' },503) };
  const auth = await getAuthenticatedUser(admin, request); if (!auth.ok) return { response: jsonResponse({ error: auth.error },auth.status) };
  return { admin, user: auth.user };
}
export const GET = async ({ request }) => {
  try { const c = await context(request); if (c.response) return c.response;
    const { data, error } = await c.admin.from('service_cancellation_requests').select(process.env.ACCOUNT_LIFECYCLE_ENABLED === 'true' ? 'id,kind,advertisement_id,status,created_at,completed_at' : 'id,kind,advertisement_id,status,created_at').eq('user_id',c.user.id).order('created_at',{ ascending: false }).limit(100);
    return error ? jsonResponse({ error: 'No se pudieron consultar las solicitudes.' },503) : jsonResponse({ requests: data ?? [] });
  } catch { return jsonResponse({ error: 'No se pudieron consultar las solicitudes.' },500); }
};
export const POST = async ({ request }) => {
  try { const c = await context(request); if (c.response) return c.response;
    const body = await readJsonBody(request,{ maxBytes: 1500 }); if (!body.ok) return jsonResponse({ error: body.error },body.status);
    const kind = body.data?.kind, ad = body.data?.advertisementId ?? null;
    if (!['account','advertising'].includes(kind) || (kind === 'account' && ad !== null) || (kind === 'advertising' && (typeof ad !== 'string' || !UUID.test(ad)))) return jsonResponse({ error: 'Elegí una gestión válida.' },400);
    const { data, error } = await c.admin.rpc('request_service_cancellation',{ p_actor:c.user.id,p_kind:kind,p_advertisement:ad });
    if (error) return jsonResponse({ error: String(error.message ?? '').includes('advertisement_not_available') ? 'No se encontró la publicidad.' : 'No se pudo registrar la solicitud.' }, String(error.message ?? '').includes('advertisement_not_available') ? 404 : 503);
    return jsonResponse({ ok:true, code:data },201);
  } catch { return jsonResponse({ error: 'No se pudo registrar la solicitud.' },500); }
};
