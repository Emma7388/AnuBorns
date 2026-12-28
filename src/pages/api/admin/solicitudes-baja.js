/* La revisión administrativa registra el pedido; no cancela servicios ni dinero. */
import { jsonResponse } from '../../../lib/apiResponse.js';
import { requireAdmin, isConfiguredAdmin } from '../../../lib/adminAuth.js';
import { writeAdminAudit } from '../../../lib/adminAudit.js';
import { readJsonBody } from '../../../lib/serverRequest.js';
import { checkRateLimit } from '../../../lib/serverRateLimit.js';
import { getSupabaseAdmin } from '../../../lib/supabaseServer.js';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function context(request) {
  const rate = await checkRateLimit({ request, routeKey:'admin-service-cancellation',windowMs:60000,max:30 });
  if (!rate.allowed) return { response:jsonResponse({error:'Demasiadas solicitudes.'},429) };
  const admin = getSupabaseAdmin(); if (!admin) return { response:jsonResponse({error:'Servicio no disponible.'},503) };
  const access = await requireAdmin(admin,request); if (!access.ok) return { response:jsonResponse({error:access.error},access.status) };
  return { admin,user:access.user };
}
export const GET = async ({request}) => {
  try { const c = await context(request); if (c.response) return c.response;
    const requestId = new URL(request.url).searchParams.get('readiness');
    if (requestId !== null) {
      // Solo un administrador puede consultar una solicitud de baja existente.
      if (process.env.ACCOUNT_LIFECYCLE_ENABLED !== 'true') return jsonResponse({error:'Diagnóstico no disponible.'},404);
      if (!UUID.test(requestId)) return jsonResponse({error:'Solicitud inválida.'},400);
      const {data:entry,error:entryError} = await c.admin.from('service_cancellation_requests').select('user_id,kind').eq('id',requestId).maybeSingle();
      if (entryError) return jsonResponse({error:'No se pudo consultar la solicitud.'},503);
      if (!entry || entry.kind !== 'account') return jsonResponse({error:'Solicitud no encontrada.'},404);
      const [account,diagnosis] = await Promise.all([
        c.admin.auth.admin.getUserById(entry.user_id),
        c.admin.rpc('account_closure_readiness',{p_actor:entry.user_id}),
      ]);
      if (account.error || !account.data?.user || diagnosis.error || !diagnosis.data) return jsonResponse({error:'No se pudo completar el diagnóstico.'},503);
      return jsonResponse({readiness:diagnosis.data,configuredAdmin:isConfiguredAdmin(account.data.user)});
    }
    const {data,error} = await c.admin.from('service_cancellation_requests').select(process.env.ACCOUNT_LIFECYCLE_ENABLED === 'true' ? 'id,user_id,kind,advertisement_id,status,created_at,completed_at' : 'id,user_id,kind,advertisement_id,status,created_at').in('status',['pending','reviewed']).order('status',{ascending:true}).order('created_at',{ascending:true}).limit(200);
    return error ? jsonResponse({error:'No se pudieron cargar las solicitudes de baja.'},503) : jsonResponse({requests:data ?? [],readinessEnabled:process.env.ACCOUNT_LIFECYCLE_ENABLED === 'true'});
  } catch { return jsonResponse({error:'No se pudieron cargar las solicitudes de baja.'},500); }
};
export const POST = async ({request}) => {
  try { const c = await context(request); if (c.response) return c.response;
    const body = await readJsonBody(request,{maxBytes:1000}); const id = String(body.data?.id ?? '');
    if (!body.ok || !UUID.test(id)) return jsonResponse({error:'Solicitud inválida.'},400);
    // La baja solo se habilita con la migración completa y tras revisión.
    const action = String(body.data?.action ?? 'review');
    if (!['review','deactivate'].includes(action)) return jsonResponse({error:'Acción inválida.'},400);
    if (action === 'deactivate') {
      if (process.env.ACCOUNT_LIFECYCLE_ENABLED !== 'true') return jsonResponse({error:'Baja no disponible.'},404);
      const {data:entry,error:entryError} = await c.admin.from('service_cancellation_requests').select('user_id,kind,status,completed_at').eq('id',id).maybeSingle();
      if (entryError) return jsonResponse({error:'No se pudo validar la solicitud.'},503);
      if (!entry || entry.kind !== 'account' || entry.user_id === c.user.id) return jsonResponse({error:'Solicitud no disponible.'},404);
      const account = await c.admin.auth.admin.getUserById(entry.user_id);
      if (account.error || !account.data?.user) return jsonResponse({error:'No se pudo validar la cuenta.'},503);
      if (isConfiguredAdmin(account.data.user)) return jsonResponse({error:'La cuenta requiere revisión administrativa.'},409);
      const audit = await writeAdminAudit(c.admin,{actorUserId:c.user.id,event:'service_cancellation_review',action:'deactivate_requested',reason:'Baja solicitada',status:'requested',metadata:{request_id:id},request});
      if (!audit.ok) return jsonResponse({error:'No se pudo auditar la solicitud.'},503);
      // La RPC vuelve a comprobar la solicitud y las operaciones bajo bloqueo.
      const {data:outcome,error} = await c.admin.rpc('deactivate_account_lifecycle',{p_request:id,p_admin:c.user.id});
      if (error) return jsonResponse({error:'No se pudo procesar la baja.'},503);
      if (outcome === 'deactivated' || outcome === 'already_completed') return jsonResponse({ok:true,status:outcome});
      if (outcome === 'needs_review') return jsonResponse({error:'La cuenta requiere revisión por operaciones o estado pendiente.'},409);
      return jsonResponse({error:'Solicitud no disponible.'},409);
    }
    const audit = await writeAdminAudit(c.admin,{actorUserId:c.user.id,event:'service_cancellation_review',action:'mark_reviewed',reason:'Revisión administrativa',status:'requested',metadata:{request_id:id},request});
    if (!audit.ok) return jsonResponse({error:'No se pudo auditar la revisión.'},503);
    const {data,error} = await c.admin.from('service_cancellation_requests').update({status:'reviewed',reviewed_at:new Date().toISOString(),reviewed_by:c.user.id}).eq('id',id).eq('status','pending').select('id').maybeSingle();
    return error || !data ? jsonResponse({error:'No se pudo actualizar la solicitud.'},409) : jsonResponse({ok:true});
  } catch { return jsonResponse({error:'No se pudo actualizar la solicitud.'},500); }
};
