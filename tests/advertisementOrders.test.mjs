// Sin llamadas externas: pruebas de identidad, estados y cancelación idempotente.
import test from 'node:test';
import assert from 'node:assert/strict';
import { advertisementOrderReference, classifyAdvertisementOrder, cancelAdvertisementOrder, createAdvertisementOrder, applyAdvertisementOrder, findAdvertisementOrder } from '../src/lib/advertisementOrders.js';
const recordId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const order = { id: 'ORD123', external_reference: advertisementOrderReference(recordId), total_amount: '5000.00', currency: 'ARS', status: 'created' };
const classify = (value) => classifyAdvertisementOrder(value, { recordId, orderId: 'ORD123' });
test('acepta solo la orden, referencia, importe y moneda esperados', () => {
  assert.equal(classify(order), 'cancelable');
  assert.equal(classify({ ...order, total_amount: '5001' }), 'invalid');
  assert.equal(classify({ ...order, currency: 'USD' }), 'invalid');
  assert.equal(classify({ ...order, external_reference: 'otra' }), 'invalid');
});
test('no confunde procesamiento o reembolso parcial con acreditación', () => {
  assert.equal(classify({ ...order, status: 'processing' }), 'pending');
  assert.equal(classify({ ...order, status: 'failed' }), 'failed');
  assert.equal(classify({ ...order, status: 'processed', status_detail: 'partially_refunded' }), 'review');
  assert.equal(classify({ ...order, status: 'processed', status_detail: 'accredited' }), 'approved');
});
test('notificación solo actualiza la orden vinculada y nunca otra referencia', async () => {
  const calls = [];
  const admin = { from() { const q = { select() { return q; }, eq() { return q; }, async maybeSingle() { return { data: { id: recordId, mp_order_id: 'ORD123', checkout_kind: 'order' }, error: null }; } }; return q; }, async rpc(name, args) { calls.push({ name, args }); return { data: { ok: true, status: 'approved' }, error: null }; } };
  assert.deepEqual(await applyAdvertisementOrder(admin, { ...order, external_reference: 'otro' }), { handled: false });
  assert.equal((await applyAdvertisementOrder(admin, { ...order, id: 'ORDOTHER' })).ok, false);
  assert.equal(calls.length, 0);
  assert.equal((await applyAdvertisementOrder(admin, { ...order, status: 'processed', status_detail: 'accredited' })).status, 'verification_pending');
  assert.equal(calls.length, 0);
  assert.equal((await applyAdvertisementOrder(admin, { ...order, status: 'processed', status_detail: 'accredited' }, { confirmedByWebhook: true })).ok, true);
  assert.equal(calls[0].args.p_state, 'approved');
});
test('cancela una orden sin pagar y vuelve a consultar el estado', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    const value = calls.length === 1 ? order : { ...order, status: 'canceled' };
    return { ok: true, json: async () => value };
  };
  const result = await cancelAdvertisementOrder({ fetchImpl, token: 'ficticio', recordId, orderId: 'ORD123' });
  assert.equal(result.state, 'canceled');
  assert.equal(calls.length, 3);
  assert.equal(calls[1].options.headers['X-Idempotency-Key'], `advertisement-cancel-${recordId}`);
});
test('si la orden ya se pagó no solicita cancelación', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, json: async () => ({ ...order, status: 'processed', status_detail: 'accredited' }) }; };
  assert.equal((await cancelAdvertisementOrder({ fetchImpl, token: 'ficticio', recordId, orderId: 'ORD123' })).state, 'approved');
  assert.equal(calls, 1);
});
test('un error de conexión o una identidad dudosa no se da por cancelada', async () => {
  assert.equal((await cancelAdvertisementOrder({ fetchImpl: async () => { throw Error('timeout'); }, token: 'ficticio', recordId, orderId: 'ORD123' })).state, 'retry');
  assert.equal((await cancelAdvertisementOrder({ fetchImpl: async () => ({ ok: true, json: async () => ({ ...order, id: 'OTRA' }) }), token: 'ficticio', recordId, orderId: 'ORD123' })).state, 'retry');
});
test('crear reutiliza una clave estable y acepta solo el checkout de Mercado Pago', async () => {
  let options;
  const fetchImpl = async (_url, request) => { options = request; return { ok: true, json: async () => ({ ...order, checkout_url: 'https://www.mercadopago.com.ar/checkout/v1/redirect' }) }; };
  const params = { fetchImpl, token: 'ficticio', recordId, brand: 'Firma', email: 'test@example.invalid', siteUrl: 'https://example.invalid' };
  assert.equal((await createAdvertisementOrder(params)).state, 'created');
  assert.equal(options.headers['X-Idempotency-Key'], `advertisement-create-${recordId}`);
  assert.equal(JSON.parse(options.body).external_reference, advertisementOrderReference(recordId));
  assert.equal((await createAdvertisementOrder({ ...params, fetchImpl: async () => ({ ok: true, json: async () => ({ ...order, checkout_url: 'https://otro.example/checkout' }) }) })).state, 'retry');
});
test('recuperar exige exactamente una orden y comprueba sus datos completos', async () => {
  const params = { token: 'ficticio', recordId, createdAt: '2026-12-25T00:00:00Z', now: Date.parse('2026-12-26T00:00:00Z') };
  const none = async () => ({ ok: true, json: async () => ({ data: [], paging: { total: '0' } }) });
  assert.equal((await findAdvertisementOrder({ ...params, fetchImpl: none })).state, 'retry');
  const found = async (url) => ({ ok: true, json: async () => url.includes('?') ? { data: [order], paging: { total: '1' } } : { ...order, checkout_url: 'https://www.mercadopago.com.ar/checkout/v1/redirect' } });
  assert.equal((await findAdvertisementOrder({ ...params, fetchImpl: found })).state, 'found');
});
