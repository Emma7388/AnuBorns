// Simula el bloqueo del checkout sin conectarse a servicios reales.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
const lib = (name) => new URL(`../src/lib/${name}.js`, import.meta.url);
let queries = 0;
const admin = { from() { queries++; const q = { select() { return q; }, eq() { return q; }, async maybeSingle() { return { data: { id: 'ad', retirement_started_at: '2026-12-26T00:00:00Z' }, error: null }; } }; return q; } };
await mock.module(lib('serverAuth'), { exports: { getAuthenticatedUser: async () => ({ ok: true, user: { id: 'owner' } }) } });
await mock.module(lib('serverRateLimit'), { exports: { checkRateLimit: async () => ({ allowed: true }) } });
await mock.module(lib('supabaseServer'), { exports: { getSupabaseAdmin: () => admin } });
await mock.module(lib('serverRequest'), { exports: { readJsonBody: async () => ({ ok: true, data: { advertisement_id: 'ad' } }) } });
process.env.MERCADOPAGO_ACCESS_TOKEN = 'ficticio';
process.env.SITE_URL = 'https://example.invalid';
const { POST } = await import('../src/pages/api/advertisement-checkout.js');
test('no genera ni reabre un checkout cuando comenzó el retiro', async () => {
  const response = await POST({ request: new Request('http://localhost/api/advertisement-checkout', { method: 'POST' }) });
  assert.equal(response.status, 409);
  assert.equal(queries, 1);
});
