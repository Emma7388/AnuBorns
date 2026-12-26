/* Inventario de SQL guardados: lectura por Management API y comparacion local.
   No ejecuta SQL ni cambia consultas; nunca guarda el token ni el SQL remoto. */
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Solo se ignoran BOM, diferencias de salto de linea y espacios exteriores;
// no se cambia el contenido de las cadenas o los comentarios SQL.
export const normalizeSql = (sql) => String(sql).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();

export function buildInventory(snippets, files) {
  const groups = new Map();
  for (const item of snippets) {
    if (typeof item.sql !== 'string') throw new Error('Una consulta no contiene SQL legible.');
    const normalized = normalizeSql(item.sql);
    if (normalized) groups.set(normalized, [...(groups.get(normalized) ?? []), item.id]);
  }
  return snippets.map((item) => {
    const normalized = normalizeSql(item.sql);
    const matches = normalized ? files.filter((file) => normalizeSql(file.sql) === normalized).map((file) => file.name) : [];
    const duplicates = normalized ? (groups.get(normalized) ?? []).filter((id) => id !== item.id) : [];
    // El informe solo contiene metadatos y coincidencias, nunca el SQL remoto.
    return { id: item.id, nombre_actual: item.name, actualizado: item.updatedAt, archivos_exactos: matches, duplicados_exactos: duplicates };
  });
}

// Windows Terminal puede envolver el pegado en secuencias ANSI invisibles.
// Se eliminan antes de autenticar; el valor nunca se imprime ni se guarda.
export const cleanPastedToken = (value) => String(value).replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').trim();

// Entrada oculta en terminal interactiva; el token permanece solo en memoria.
async function readToken() {
  if (!process.stdin.isTTY) throw new Error('Se necesita una terminal interactiva para ingresar el token.');
  process.stdout.write('Pega el token de lectura y presiona Enter (no se mostrara): ');
  const input = process.stdin;
  const previousRaw = input.isRaw;
  return new Promise((accept, reject) => {
    let token = '';
    const finish = (error) => {
      input.removeListener('data', onData);
      input.setRawMode(Boolean(previousRaw));
      input.pause();
      process.stdout.write('\n');
      if (error) reject(error); else accept(cleanPastedToken(token));
    };
    const onData = (chunk) => {
      for (const char of String(chunk)) {
        if (char === '\u0003') return finish(new Error('Operacion cancelada.'));
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u007f' || char === '\b') token = token.slice(0, -1);
        else if (char === '\u001b' || char >= ' ') token += char;
      }
    };
    input.setEncoding('utf8');
    input.setRawMode(true);
    input.on('data', onData);
    input.resume();
  });
}

export async function apiGet(path, token, action) {
  // Solo GET al dominio oficial; no seguir redirecciones ni registrar respuestas.
  const response = await fetch(`https://api.supabase.com${path}`, {
    method: 'GET', headers: { Authorization: `Bearer ${token}` },
    redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    // Un 403 puede traer permisos faltantes. Solo mostrar codigos conocidos,
    // nunca el cuerpo completo, el token o contenido de consultas.
    let detail = '';
    if (response.status === 403) {
      const payload = await response.json().catch(() => null);
      const reported = Array.isArray(payload?.missing_permissions) ? payload.missing_permissions : [];
      const allowed = new Set(['snippets_read', 'projects_read', 'project_settings_read', 'database_read']);
      const known = [...new Set(reported.filter((value) => typeof value === 'string' && allowed.has(value)))];
      detail = known.length ? ` Permisos informados: ${known.join(', ')}.` : ' Supabase no informo permisos identificables; revisar el alcance del token.';
    }
    throw new Error(`Supabase rechazo ${action} (HTTP ${response.status}).${detail}`);
  }
  return response.json();
}

async function main() {
  const projectRef = String(process.argv[2] ?? '').trim();
  if (!/^[a-z0-9]{5,40}$/.test(projectRef)) throw new Error('Indica la referencia del proyecto como argumento.');
  const docsDir = resolve('docs');
  const names = (await readdir(docsDir)).filter((name) => name.toLowerCase().endsWith('.sql'));
  const files = await Promise.all(names.map(async (name) => ({ name, sql: await readFile(join(docsDir, name), 'utf8') })));
  const token = await readToken();
  if (!token) throw new Error('No se ingreso un token.');
  if (!/^sbp_[A-Za-z0-9_-]+$/.test(token)) throw new Error('El valor ingresado no tiene el formato de un token personal de Supabase.');
  // Informar solo la recepcion; el valor y su longitud permanecen ocultos.
  console.log('Token recibido con formato de Supabase; verificando acceso...');
  const snippets = [];
  const ids = new Set();
  const cursors = new Set();
  let cursor = '';
  // Leer todas las paginas sin duplicar ni entrar en un bucle por un cursor repetido.
  do {
    const query = new URLSearchParams({ project_ref: projectRef, limit: '100' });
    if (cursor) query.set('cursor', cursor);
    const page = await apiGet(`/v1/snippets?${query}`, token, 'el listado de consultas');
    if (!Array.isArray(page?.data)) throw new Error('La lista recibida no tiene el formato esperado.');
    for (const item of page.data) {
      const id = String(item?.id ?? '');
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id) || ids.has(id)) throw new Error('La lista contiene identificadores invalidos o repetidos.');
      ids.add(id);
      const detail = await apiGet(`/v1/snippets/${encodeURIComponent(id)}`, token, 'la lectura de una consulta');
      snippets.push({ id, name: String(detail?.name ?? item?.name ?? ''), updatedAt: detail?.updated_at ?? item?.updated_at ?? null, sql: detail?.content?.sql });
    }
    cursor = String(page.cursor ?? '');
    if (cursor && cursors.has(cursor)) throw new Error('Supabase devolvio un cursor repetido.');
    if (cursor) cursors.add(cursor);
    process.stdout.write(`\rConsultas leidas: ${snippets.length}`);
  } while (cursor);
  process.stdout.write('\n');
  const rows = buildInventory(snippets, files);
  const outputDir = resolve('tmp');
  await mkdir(outputDir, { recursive: true });
  const output = join(outputDir, `inventario-supabase-${Date.now()}.json`);
  await writeFile(output, JSON.stringify({ proyecto: projectRef, generado: new Date().toISOString(), consultas: rows }, null, 2), { encoding: 'utf8', flag: 'wx' });
  console.log(`Inventario: ${output}`);
  console.log(`Consultas: ${rows.length}; coincidencias exactas: ${rows.filter((row) => row.archivos_exactos.length === 1).length}; para revisar: ${rows.filter((row) => row.archivos_exactos.length !== 1).length}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(`No se pudo completar el inventario: ${error.message}`); process.exitCode = 1; });
}
