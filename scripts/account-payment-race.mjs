// Prueba funciones temporales aisladas; nunca imprime credenciales.
import {readFile} from 'node:fs/promises';
const raw=await readFile(new URL('../.env.local',import.meta.url),'utf8');
const env={};
for(const line of raw.split(/\r?\n/)){
 const match=line.match(/^\s*(?:export\s+)?(SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY)\s*=(.*)$/);
 if(match)env[match[1]]=match[2].trim().replace(/^['"]|['"]$/g,'');
}
let origin;
try{const url=new URL(env.SUPABASE_URL);if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co'))throw Error();origin=url.origin;}
catch{console.error('Falta una URL de Supabase válida.');process.exit(1);}
if(!env.SUPABASE_SERVICE_ROLE_KEY){console.error('Falta la credencial de servidor en el entorno local.');process.exit(1);}
async function call(name,kind){
 const response=await fetch(`${origin}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({p_kind:kind}),signal:AbortSignal.timeout(20000)});
 return response.ok?{ok:true,data:await response.json()}:{ok:false,status:response.status};
}
async function pair(first,second,kind){const a=call(first,kind);await new Promise(resolve=>setTimeout(resolve,1000));return Promise.all([a,call(second,kind)]);}
try{
 for(const [kind,label] of [['advertisement','Publicidad'],['publication','Publicación']]){
  const [payment,close]=await pair('ab_account_payment_first','ab_account_payment_close_second',kind);
  if(!payment.ok||!close.ok)throw Error(`${label}: respuesta HTTP ${payment.status??200}/${close.status??200}`);
  const first=payment.data==='reserved'&&close.data?.result==='needs_review'&&Number(close.data?.wait_seconds)>=1;
  console.log(`${label}: pago primero; baja en revisión: ${first?'sí':'no confirmado'}. Espera: ${close.data?.wait_seconds??'desconocida'} s.`);
  if(!first)throw Error(`${label}: primer escenario no confirmado`);
  const [closing,secondPayment]=await pair('ab_account_payment_close_first','ab_account_payment_second',kind);
  if(!closing.ok||!secondPayment.ok)throw Error(`${label}: respuesta HTTP ${closing.status??200}/${secondPayment.status??200}`);
  const second=closing.data==='deactivated'&&secondPayment.data?.result==='account_not_available'&&Number(secondPayment.data?.wait_seconds)>=1;
  console.log(`${label}: baja primero; pago bloqueado: ${second?'sí':'no confirmado'}. Espera: ${secondPayment.data?.wait_seconds??'desconocida'} s.`);
  if(!second)throw Error(`${label}: segundo escenario no confirmado`);
 }
 console.log('Bloqueos verificados; falta comprobar el estado final y limpiar.');
}catch(error){console.error(`${error.message}. No repetir sin revisar y limpiar.`);process.exitCode=1;}
