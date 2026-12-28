import test from 'node:test';
import assert from 'node:assert/strict';
import { validateWithdrawalInput } from '../src/lib/withdrawalInput.js';

test('acepta la referencia sin sesión ni motivo obligatorio', () => {
  assert.deepEqual(validateWithdrawalInput({ email: ' USUARIO@example.com ', reference: 'Compra 123' }), { ok: true, value: { email: 'usuario@example.com', reference: 'Compra 123', detail: '', kind: 'purchase' } });
});
test('rechaza datos vacíos o de longitud excesiva', () => {
  assert.equal(validateWithdrawalInput({ email: 'mal', reference: '123' }).ok, false);
  assert.equal(validateWithdrawalInput({ email: 'a@b.com', reference: '' }).ok, false);
  assert.equal(validateWithdrawalInput({ email: 'a@b.com', reference: '1', detail: 'x'.repeat(1001) }).ok, false);
});

test('valida solicitudes públicas de cuenta o publicidad', () => {
  for (const reference of ['Cuenta', 'Publicidad']) assert.equal(validateWithdrawalInput({ kind: 'service', email: 'a@b.com', reference }).ok, true);
  assert.equal(validateWithdrawalInput({ kind: 'service', email: 'a@b.com', reference: 'otra' }).ok, false);
  assert.equal(validateWithdrawalInput({ kind: 'invalido', email: 'a@b.com', reference: 'Cuenta' }).ok, false);
});
