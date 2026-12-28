/* Registra la solicitud pública sin consultar órdenes ni ejecutar devoluciones. */
import { randomUUID } from 'node:crypto';
import { jsonResponse } from '../../lib/apiResponse.js';
import { readJsonBody } from '../../lib/serverRequest.js';
import { checkRateLimit } from '../../lib/serverRateLimit.js';
import { getSupabaseAdmin } from '../../lib/supabaseServer.js';
import { validateWithdrawalInput } from '../../lib/withdrawalInput.js';

export const POST = async ({ request }) => {
  try {
    const rate = await checkRateLimit({ request, routeKey: 'public-withdrawal', windowMs: 60000, max: 12 });
    if (!rate.allowed) return jsonResponse({ error: 'Hay demasiadas solicitudes. Intentá nuevamente en unos minutos.' }, 429);
    const body = await readJsonBody(request, { maxBytes: 6000 });
    if (!body.ok) return jsonResponse({ error: body.error }, body.status);
    const input = validateWithdrawalInput(body.data);
    if (!input.ok) return jsonResponse({ error: input.error }, 400);
    const admin = getSupabaseAdmin();
    if (!admin) return jsonResponse({ error: 'No se pudo registrar la solicitud. Intentá nuevamente.' }, 503);
    // La constancia solo se informa después de guardar exitosamente la petición.
    const id = randomUUID();
    const { error } = await admin.from('public_withdrawal_requests').insert({
      id, contact_email: input.value.email, purchase_reference: input.value.reference, detail: input.value.detail, request_kind: input.value.kind,
    });
    if (error) return jsonResponse({ error: 'No se pudo registrar la solicitud. Intentá nuevamente.' }, 503);
    return jsonResponse({ ok: true, code: id }, 201);
  } catch {
    return jsonResponse({ error: 'No se pudo registrar la solicitud. Intentá nuevamente.' }, 500);
  }
};
