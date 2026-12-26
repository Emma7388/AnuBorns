// El inventario compara contenido sin ejecutar ni divulgar el SQL remoto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { apiGet, buildInventory, cleanPastedToken, normalizeSql } from '../scripts/inventory-supabase-snippets.mjs';

test('reconoce un archivo copiado con saltos de linea diferentes', () => {
  const result = buildInventory([{ id: '1', name: 'Untitled', sql: '\ufeffselect 1;\r\n' }], [{ name: 'ejemplo.sql', sql: 'select 1;\n' }]);
  assert.deepEqual(result[0].archivos_exactos, ['ejemplo.sql']);
  assert.equal(normalizeSql('\ufeffselect 1;\r\n'), 'select 1;');
});

test('no adjudica un archivo si el SQL o los comentarios son distintos', () => {
  const result = buildInventory([{ id: '1', name: 'Untitled', sql: 'select 1; -- otro comentario' }], [{ name: 'ejemplo.sql', sql: 'select 1;' }]);
  assert.deepEqual(result[0].archivos_exactos, []);
});

test('informa duplicados y multiples candidatos sin incluir SQL', () => {
  const result = buildInventory([{ id: '1', name: 'A', sql: 'select 1;' }, { id: '2', name: 'B', sql: 'select 1;' }], [{ name: 'a.sql', sql: 'select 1;' }, { name: 'b.sql', sql: 'select 1;' }]);
  assert.deepEqual(result[0].archivos_exactos, ['a.sql', 'b.sql']);
  assert.deepEqual(result[0].duplicados_exactos, ['2']);
  assert.ok(!JSON.stringify(result).includes('select 1'));
});

test('detiene el inventario si falta el contenido de una consulta', () => {
  assert.throws(() => buildInventory([{ id: '1', name: 'Sin contenido' }], []));
});

// La respuesta fallida identifica la etapa, sin exponer el token ni el cuerpo remoto.
test('informa en que lectura ocurrio un 403 sin revelar el token', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.method, 'GET');
    return new Response('detalle-privado', { status: 403 });
  });
  await assert.rejects(apiGet('/v1/snippets', 'token-ficticio', 'el listado de consultas'), (error) => {
    assert.match(error.message, /listado.*403/);
    assert.ok(!error.message.includes('token-ficticio'));
    assert.ok(!error.message.includes('detalle-privado'));
    return true;
  });
});

// El pegado delimitado no debe alterar el token introducido de forma oculta.
test('elimina secuencias invisibles del pegado sin alterar el token', () => {
  const tokenFicticio = 'sbp_fc_ficticio123';
  assert.equal(cleanPastedToken(`\u001b[200~${tokenFicticio}\u001b[201~`), tokenFicticio);
  assert.equal(cleanPastedToken(`  ${tokenFicticio} `), tokenFicticio);
});

// Supabase solo puede revelar codigos de permisos conocidos; el resto se omite.
test('explica el permiso faltante sin divulgar otros campos del 403', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ missing_permissions: ['snippets_read', 'sbp_token_privado'], message: 'detalle-privado' }), { status: 403, headers: { 'content-type': 'application/json' } }));
  await assert.rejects(apiGet('/v1/snippets', 'token-ficticio', 'el listado de consultas'), (error) => {
    assert.match(error.message, /snippets_read/);
    assert.ok(!error.message.includes('token-ficticio'));
    assert.ok(!error.message.includes('sbp_token_privado'));
    assert.ok(!error.message.includes('detalle-privado'));
    return true;
  });
});
