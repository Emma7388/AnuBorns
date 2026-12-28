// Dos solicitudes por escenario. Usa solo funciones de ensayo con datos ficticios.
// No muestra credenciales; se requiere el esquema de prueba temporal preparado.
import {readFile} from 'node:fs/promises';
const raw=await readFile(new URL('../.env.local',import.meta.url),'utf8');
const env={};
for(const line of raw.split(/\r?\n/)){
  const match=line.match(/^\s*(?:export\s+)?(SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY)\s*=(.*)$/);
  if(match)env[match[1]]=match[2].trim().replace(/^['"]|['"]$/g,'');
}
let origin;
try{const u=new URL(env.SUPABASE_URL);if(u.protocol!=='https:'||!u.hostname.endsWith('.supabase.co'))throw Error();origin=u.origin;}
catch{console.error('Falta una URL de Supabase válida.');process.exit(1);}
if(!env.SUPABASE_SERVICE_ROLE_KEY){console.error('Falta la credencial de servidor en el entorno local.');process.exit(1);}
async function call(name){
  const r=await fetch(`${origin}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(20000)});
  return r.ok?{ok:true,data:await r.json()}:{ok:false,status:r.status};
}
async function pair(first,second){
  const a=call(first);await new Promise(resolve=>setTimeout(resolve,1000));const b=call(second);
  return Promise.all([a,b]);
}
try{
  const [purchase,close]=await pair('ab_account_trial_checkout_first','ab_account_trial_close_second');
  if(!purchase.ok||!close.ok)throw Error(`Ensayo de compra: respuesta HTTP ${purchase.status??200}/${close.status??200}`);
  const first=purchase.data?.ok===true&&close.data?.result==='needs_review'&&Number(close.data?.wait_seconds)>=1;
  console.log(`Compra primero; baja en revisión: ${first?'sí':'no confirmado'}. Espera: ${close.data?.wait_seconds??'desconocida'} s.`);
  if(!first)throw Error('El primer escenario no quedó confirmado');
  const [closeFirst,purchaseSecond]=await pair('ab_account_trial_close_first','ab_account_trial_checkout_second');
  if(!closeFirst.ok||!purchaseSecond.ok)throw Error(`Ensayo de baja: respuesta HTTP ${closeFirst.status??200}/${purchaseSecond.status??200}`);
  const second=closeFirst.data==='deactivated'&&purchaseSecond.data?.result==='account_unavailable'&&Number(purchaseSecond.data?.wait_seconds)>=1;
  console.log(`Baja primero; compra bloqueada: ${second?'sí':'no confirmado'}. Espera: ${purchaseSecond.data?.wait_seconds??'desconocida'} s.`);
  if(!second)throw Error('El segundo escenario no quedó confirmado');
  console.log('Bloqueos verificados; falta comprobar el estado final y limpiar.');
}catch(error){console.error(`${error.message}. No repetir sin revisar y limpiar.`);process.exitCode=1;}
