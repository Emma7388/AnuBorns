// Las respuestas simuladas nunca se conectan a Mercado Pago.
import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyClosedAdvertisementPreference } from '../src/lib/advertisementPreferenceClosure.js';

const reference = 'advertisement:record';
const makeFetch = ({ payments = [], expired = true, fail = false } = {}) => async (url) => {
  if (fail) throw new Error('offline');
  const body = url.includes('/payments/search')
    ? { results: payments, paging: { total: payments.length } }
    : { id: 'pref', external_reference: reference, preference_expired: expired, date_created: '2026-01-01T00:00:00Z' };
  return { ok: true, json: async () => body };
};
const run = (options) => verifyClosedAdvertisementPreference({ fetchImpl: makeFetch(options), accessToken: 'test', preferenceId: 'pref', reference, now: Date.parse('2026-12-26T00:00:00Z') });

test('confirma cierre solo si la preferencia expiró y no hay pagos', async () => assert.equal((await run({})).state, 'closed'));
test('detecta una aprobación y no la oculta', async () => assert.equal((await run({ payments: [{ id: '1', status: 'approved', external_reference: reference }] })).state, 'payment_found'));
test('un pago en proceso obliga a reintentar', async () => assert.equal((await run({ payments: [{ id: '1', status: 'in_process', external_reference: reference }] })).state, 'retry'));
test('un error o expiración sin confirmar obliga a reintentar', async () => {
  assert.equal((await run({ fail: true })).state, 'retry');
  assert.equal((await run({ expired: false })).state, 'retry');
});
test('no acepta búsquedas incompletas ni preferencias de otro comprobante', async () => {
  const base = { accessToken: 'test', preferenceId: 'pref', reference };
  const wrongPreference = async () => ({ ok: true, json: async () => ({ id: 'pref', external_reference: 'otra', preference_expired: true }) });
  assert.equal((await verifyClosedAdvertisementPreference({ ...base, fetchImpl: wrongPreference })).state, 'retry');
  const incomplete = async (url) => ({ ok: true, json: async () => url.includes('/payments/search')
    ? { results: [], paging: { total: 1 } }
    : { id: 'pref', external_reference: reference, preference_expired: true } });
  assert.equal((await verifyClosedAdvertisementPreference({ ...base, fetchImpl: incomplete })).state, 'retry');
});
test('exige leer nuevamente la preferencia después de actualizarla', async () => {
  let calls = 0;
  const fakeFetch = async (url, options) => {
    if (url.includes('/payments/search')) return { ok: true, json: async () => ({ results: [], paging: { total: 0 } }) };
    calls++;
    return { ok: true, json: async () => ({ id: 'pref', external_reference: reference, date_created: '2026-01-01T00:00:00Z', preference_expired: calls >= 3 }) };
  };
  const result = await verifyClosedAdvertisementPreference({ fetchImpl: fakeFetch, accessToken: 'test', preferenceId: 'pref', reference, now: Date.parse('2026-12-26T00:00:00Z') });
  assert.equal(result.state, 'closed');
  assert.equal(calls, 3);
});
