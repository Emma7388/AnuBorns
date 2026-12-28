/* Recuperación voluntaria: solo el usuario autenticado puede confirmarla. */
import { jsonResponse } from '../../lib/apiResponse.js';
import { getSupabaseAdmin } from '../../lib/supabaseServer.js';
import { getAccountRecoveryUser } from '../../lib/serverAuth.js';
import { checkRateLimit } from '../../lib/serverRateLimit.js';
import { readJsonBody } from '../../lib/serverRequest.js';

async function context(request) {
  if (process.env.ACCOUNT_LIFECYCLE_ENABLED !== 'true') return { response: jsonResponse({ error: 'Recuperación no disponible.' }, 404) };
  const rate = await checkRateLimit({ request, routeKey: 'account-recovery', windowMs: 60000, max: 15 });
  if (!rate.allowed) return { response: jsonResponse({ error: 'Demasiadas solicitudes. Intentá más tarde.' }, 429) };
  const admin = getSupabaseAdmin();
  if (!admin) return { response: jsonResponse({ error: 'Servicio no disponible.' }, 503) };
  const auth = await getAccountRecoveryUser(admin, request);
  if (!auth.ok) return { response: jsonResponse({ error: auth.error }, auth.status) };
  return { admin, user: auth.user };
}

/* Informa únicamente el estado de la sesión validada, sin aceptar otro usuario. */
export const GET = async ({ request }) => {
  try {
    const ctx = await context(request); if (ctx.response) return ctx.response;
    const { data, error } = await ctx.admin.from('account_lifecycle').select('status,recover_until').eq('user_id', ctx.user.id).maybeSingle();
    if (error || (data && !['active','inactive'].includes(data.status))) return jsonResponse({ error: 'No se pudo consultar la cuenta.' }, 503);
    if (!data || data.status === 'active') return jsonResponse({ status: 'active' });
    const deadline = Date.parse(data.recover_until);
    if (!Number.isFinite(deadline)) return jsonResponse({ error: 'La cuenta necesita revisión.' }, 503);
    return jsonResponse({ status: deadline > Date.now() ? 'inactive' : 'expired', recoverUntil: data.recover_until });
  } catch { return jsonResponse({ error: 'No se pudo consultar la cuenta.' }, 500); }
};

/* La RPC decide con bloqueo y plazo de base de datos; nunca acepta otro actor. */
export const POST = async ({ request }) => {
  try {
    const ctx = await context(request); if (ctx.response) return ctx.response;
    const body = await readJsonBody(request, { maxBytes: 1000 });
    if (!body.ok) return jsonResponse({ error: body.error }, body.status);
    if (body.data?.confirm !== true) return jsonResponse({ error: 'Confirmá que querés recuperar la cuenta.' }, 400);
    const { data, error } = await ctx.admin.rpc('reactivate_account_lifecycle', { p_actor: ctx.user.id });
    if (error) return jsonResponse({ error: 'No se pudo recuperar la cuenta.' }, 503);
    if (data === 'reactivated' || data === 'active') return jsonResponse({ ok: true, status: 'active' });
    if (data === 'expired') return jsonResponse({ error: 'El plazo de recuperación terminó. Contactá a administración.' }, 409);
    if (data === 'blocked') return jsonResponse({ error: 'La cuenta requiere revisión administrativa.' }, 403);
    return jsonResponse({ error: 'La cuenta no está disponible para recuperación.' }, 409);
  } catch { return jsonResponse({ error: 'No se pudo recuperar la cuenta.' }, 500); }
};
