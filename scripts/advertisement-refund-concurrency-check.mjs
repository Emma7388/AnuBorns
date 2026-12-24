// Ensayo concurrente limitado a las funciones y registros ficticios.
import { createRequire } from 'node:module';
const require = createRequire(`${process.cwd()}/package.json`);
const { createClient } = require('@supabase/supabase-js');
const url = process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error('Falta configuración local de Supabase.'); process.exit(1); }
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function race(firstName, secondName, number) {
  const first = Promise.resolve(db.rpc(firstName, { p_case: number, p_hold: true }));
  await delay(1000);
  const second = Promise.resolve(db.rpc(secondName, { p_case: number, p_hold: false }));
  const [a, b] = await Promise.all([first, second]);
  if (a.error || b.error) {
    const info = r => ({ estado_http: r.status, codigo: /^[A-Za-z0-9_]{1,32}$/.test(String(r.error?.code ?? '')) ? r.error.code : null });
    console.error(JSON.stringify({ primera: info(a), segunda: info(b) }));
    throw new Error('No se completó la prueba; verificar los estados antes de repetir.');
  }
  return { primero: a.data, segundo: b.data };
}
try {
  const refundFirst = await race('ab_adv_trial_refund', 'ab_adv_trial_review', 1);
  const reviewFirst = await race('ab_adv_trial_review', 'ab_adv_trial_refund', 2);
  const ok = refundFirst.primero?.ok === true && refundFirst.segundo?.updated === false && Number(refundFirst.segundo?.wait_seconds) >= 1 && reviewFirst.primero?.updated === true && reviewFirst.segundo?.ok === true && Number(reviewFirst.segundo?.wait_seconds) >= 1;
  console.log(JSON.stringify({ reembolso_primero: refundFirst, revision_primero: reviewFirst, bloqueos_confirmados: ok }, null, 2));
  if (!ok) process.exitCode = 1;
} catch (error) { console.error(error.message); process.exitCode = 1; }
