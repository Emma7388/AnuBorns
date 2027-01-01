import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateLoadTestSettings } from '../scripts/k6/guard.js';

test('el ensayo rechaza producción, puertos inesperados y ausencia de confirmación', () => {
  for (const target of ['https://anuborns.vercel.app', 'http://localhost:4321', 'http://localhost:54399/checkout', 'http://localhost:54399.evil.test']) {
    assert.throws(() => validateLoadTestSettings({ target, isolation: 'YES', users: 10 }));
  }
  assert.throws(() => validateLoadTestSettings({ target: 'http://localhost:54399', isolation: '', users: 10 }));
});

test('permite solo los niveles previstos en el servidor de ensayo confirmado', () => {
  assert.equal(validateLoadTestSettings({ target: 'http://localhost:54399', isolation: 'YES', users: '' }), 1);
  assert.equal(validateLoadTestSettings({ target: 'http://127.0.0.1:54399', isolation: 'YES', users: '50' }), 50);
  assert.throws(() => validateLoadTestSettings({ target: 'http://[::1]:54399', isolation: 'YES', users: '9999' }));
});
