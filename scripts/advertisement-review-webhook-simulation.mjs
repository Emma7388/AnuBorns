// Prueba local de rutas reales con Supabase y Mercado Pago simulados.
// La concurrencia PostgreSQL se comprueba por separado en el ensayo SQL.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const moduleUrl = relative => pathToFileURL(path.join(process.cwd(), relative)).href;
process.env.MERCADOPAGO_ACCESS_TOKEN = 'token-ficticio';
process.env.MERCADOPAGO_WEBHOOK_SECRET = 'secreto-ficticio';
const adId = '10000000-0000-4000-8000-000000000001';
const paymentId = '20000000-0000-4000-8000-000000000001';
let state; let beforeAdminUpdate;
function reset() {
  state = { ad: { id: adId, user_id: 'user-test', brand_name: 'Prueba', image_url: 'imagen', status: 'pending_review', current_payment_id: paymentId }, payment: { id: paymentId, advertisement_id: adId, status: 'approved' } };
  beforeAdminUpdate = null;
}
// Mantiene el filtro condicional para simular que el webhook cambia el estado
// después de la lectura del pago pero antes de guardar la revisión.
const db = {
  from(table) {
    let operation = 'select'; let changes; const filters = [];
    const query = {
      select() { return query; },
      update(value) { operation = 'update'; changes = value; return query; },
      eq(key, value) { filters.push([key, value]); return query; },
      is(key, value) { filters.push([key, value]); return query; },
      async maybeSingle() {
        if (operation === 'update' && beforeAdminUpdate) { const callback = beforeAdminUpdate; beforeAdminUpdate = null; await callback(); }
        const row = table === 'advertisements' ? state.ad : table === 'advertisement_payments' ? state.payment : null;
        if (!row || !filters.every(([key, value]) => value === null ? row[key] == null : row[key] === value)) return { data: null, error: null };
        if (operation === 'update') Object.assign(row, changes);
        return { data: { ...row }, error: null };
      },
    };
    return query;
  },
  async rpc(name, args) {
    if (name !== 'apply_advertisement_payment' || args.p_record_id !== paymentId || args.p_status !== 'refunded') throw new Error('RPC inesperada en ensayo');
    state.payment.status = 'refunded'; state.ad.status = 'cancelled';
    return { data: { ok: true, advertisement_status: 'cancelled' }, error: null };
  },
};
mock.module(moduleUrl('src/lib/supabaseServer.js'), { exports: { getSupabaseAdmin: () => db } });
mock.module(moduleUrl('src/lib/adminAuth.js'), { exports: { requireAdmin: async () => ({ ok: true, user: { id: 'admin-ficticio' } }) } });
mock.module(moduleUrl('src/lib/adminAudit.js'), { exports: { writeAdminAudit: async () => ({ ok: true }) } });
mock.module(moduleUrl('src/lib/serverRateLimit.js'), { exports: { checkRateLimit: async () => ({ allowed: true }) } });
mock.module(moduleUrl('src/lib/publicationPayments.js'), { exports: { applyPublicationPayment: async () => ({ handled: false }) } });
const admin = await import(moduleUrl('src/pages/api/admin/advertisements.js'));
const webhook = await import(moduleUrl('src/pages/api/mercadopago-webhook.js'));
globalThis.fetch = async () => new Response(JSON.stringify({ id: 12345, external_reference: `advertisement:${paymentId}`, transaction_amount: 5000, currency_id: 'ARS', status: 'refunded' }), { status: 200, headers: { 'content-type': 'application/json' } });
function adminRequest() { return new Request('https://test.invalid/api/admin/advertisements', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ advertisement_id: adId, action: 'approve' }) }); }
function webhookRequest() {
 const ts = String(Date.now()); const requestId = 'solicitud-ficticia';
 const signature = createHmac('sha256', 'secreto-ficticio').update(`id:12345;request-id:${requestId};ts:${ts};`).digest('hex');
 return new Request('https://test.invalid/api/mercadopago-webhook?data.id=12345', { method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': requestId, 'x-signature': `ts=${ts},v1=${signature}` }, body: JSON.stringify({ type: 'payment', data: { id: '12345' } }) });
}
test('reembolso durante la revisión impide aprobar la publicidad', async () => {
 reset(); let webhookStatus;
 beforeAdminUpdate = async () => { webhookStatus = (await webhook.POST({ request: webhookRequest() })).status; };
 const response = await admin.POST({ request: adminRequest() });
 assert.equal(webhookStatus, 200); assert.equal(response.status, 500);
 assert.equal(state.ad.status, 'cancelled'); assert.equal(state.payment.status, 'refunded');
});
test('reembolso posterior a la aprobación cancela la publicidad', async () => {
 reset();
 const review = await admin.POST({ request: adminRequest() });
 assert.equal(review.status, 200); assert.equal(state.ad.status, 'approved');
 const refund = await webhook.POST({ request: webhookRequest() });
 assert.equal(refund.status, 200); assert.equal(state.ad.status, 'cancelled'); assert.equal(state.payment.status, 'refunded');
});

test('un retiro durante la revisión impide volver a publicar', async () => {
 reset();
 beforeAdminUpdate = async () => { state.ad.archived_at = '2026-12-01T00:00:00Z'; };
 const review = await admin.POST({ request: adminRequest() });
 assert.equal(review.status, 500); assert.equal(state.ad.status, 'pending_review');
});
test('una verificación de retiro durante la revisión también impide aprobar', async () => {
 reset();
 beforeAdminUpdate = async () => { state.ad.retirement_started_at = '2026-12-27T00:00:00Z'; };
 const review = await admin.POST({ request: adminRequest() });
 assert.equal(review.status, 500); assert.equal(state.ad.status, 'pending_review');
});
