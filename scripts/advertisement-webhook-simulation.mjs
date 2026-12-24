// Pruebas locales del webhook de publicidad: no llaman a Supabase ni Mercado Pago.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.cwd();
const moduleUrl = (relative) => pathToFileURL(path.join(root, relative)).href;
// Sólo valores sintéticos, aislados del archivo de entorno real.
process.env.MERCADOPAGO_ACCESS_TOKEN = 'token-ficticio';
process.env.MERCADOPAGO_WEBHOOK_SECRET = 'secreto-ficticio';
let calls = [];
let rpcFailure = false;
const db = { rpc: async (name, args) => {
  calls.push({ name, args });
  return rpcFailure ? { data: null, error: { message: 'fallo simulado' } } : { data: { ok: true, advertisement_status: 'cancelled' }, error: null };
}};
mock.module(moduleUrl('src/lib/supabaseServer.js'), { namedExports: { getSupabaseAdmin: () => db } });
// La publicación se descarta para permitir que el webhook identifique publicidad.
mock.module(moduleUrl('src/lib/publicationPayments.js'), { namedExports: { applyPublicationPayment: async () => ({ handled: false }) } });
const { POST } = await import(moduleUrl('src/pages/api/mercadopago-webhook.js'));
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => new Response(JSON.stringify({ id: 12345, external_reference: 'advertisement:00000000-0000-4000-8000-000000000001', transaction_amount: 5000, currency_id: 'ARS', status: 'refunded' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
function request(valid = true) {
  const ts = String(Date.now());
  const requestId = 'solicitud-ficticia';
  const signature = createHmac('sha256', 'secreto-ficticio').update(`id:12345;request-id:${requestId};ts:${ts};`).digest('hex');
  return new Request('https://test.invalid/api/mercadopago-webhook?data.id=12345', { method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': requestId, 'x-signature': `ts=${ts},v1=${valid ? signature : '0'.repeat(64)}` }, body: JSON.stringify({ type: 'payment', data: { id: '12345' } }) });
}
test('el webhook entrega el reembolso verificado a la RPC de publicidad', async () => {
  calls = []; rpcFailure = false;
  const response = await POST({ request: request() });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'apply_advertisement_payment');
  assert.equal(calls[0].args.p_status, 'refunded');
  assert.equal(calls[0].args.p_amount, 5000);
  assert.equal(calls[0].args.p_currency, 'ARS');
});
test('si falla la RPC, el webhook informa un error recuperable', async () => {
  calls = []; rpcFailure = true;
  const response = await POST({ request: request() });
  assert.equal(response.status, 503);
  assert.equal(calls.length, 1);
});
test('una firma inválida no actualiza el comprobante', async () => {
  calls = []; rpcFailure = false;
  const response = await POST({ request: request(false) });
  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
});
process.on('exit', () => { globalThis.fetch = originalFetch; });
