// Prueba la ruta real con base simulada; no envía datos a Supabase.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
let state = { rows: [], fail: false, allowed: true };
const mod = name => new URL(`../src/lib/${name}.js`, import.meta.url);
const admin = { from(name) { assert.equal(name, 'public_withdrawal_requests'); return { async insert(row) { state.rows.push(row); return { error: state.fail ? { message: 'error' } : null }; } }; } };
await mock.module(mod('apiResponse'), { exports: { jsonResponse: (body, status = 200) => Response.json(body, { status }) } });
await mock.module(mod('serverRequest'), { exports: { readJsonBody: async req => ({ ok: true, data: await req.json() }) } });
await mock.module(mod('serverRateLimit'), { exports: { checkRateLimit: async () => ({ allowed: state.allowed }) } });
await mock.module(mod('supabaseServer'), { exports: { getSupabaseAdmin: () => admin } });
const { POST } = await import('../src/pages/api/arrepentimiento.js');
const submit = body => POST({ request: new Request('http://localhost/api/arrepentimiento', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
test('acepta sin cuenta y solo devuelve constancia tras registrar', async () => {
  state = { rows: [], fail: false, allowed: true };
  const res = await submit({ email: 'a@example.com', reference: 'Compra 1' });
  const body = await res.json(); assert.equal(res.status, 201); assert.equal(body.code, state.rows[0].id); assert.equal(state.rows[0].purchase_reference, 'Compra 1');
});
test('rechaza datos incompletos y no ofrece constancia si falla la base', async () => {
  state = { rows: [], fail: false, allowed: true };
  assert.equal((await submit({ email: 'x', reference: '1' })).status, 400); assert.equal(state.rows.length, 0);
  state.fail = true; const res = await submit({ email: 'a@example.com', reference: '1' }); assert.equal(res.status, 503); assert.equal((await res.json()).code, undefined);
});
test('el límite no procesa ni registra solicitudes adicionales', async () => {
  state = { rows: [], fail: false, allowed: false }; assert.equal((await submit({ email: 'a@example.com', reference: '1' })).status, 429); assert.equal(state.rows.length, 0);
});

test('registra una baja pública sin sesión y distingue el servicio', async () => {
  state = { rows: [], fail: false, allowed: true };
  const res = await submit({ kind: 'service', email: 'a@example.com', reference: 'Publicidad' });
  assert.equal(res.status, 201); assert.equal(state.rows[0].request_kind, 'service');
  assert.equal(state.rows[0].purchase_reference, 'Publicidad');
});
