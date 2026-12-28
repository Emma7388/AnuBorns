// Ensayo paralelo con funciones y datos ficticios; no imprime credenciales.
import {readFile} from 'node:fs/promises';
const text=await readFile(new URL('../.env.local', import.meta.url),'utf8');
const env={};
for(const line of text.split(/\r?\n/)){
 const match=line.match(/^\s*(?:export\s+)?(SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY)\s*=(.*)$/);
 if(match)env[match[1]]=match[2].trim().replace(/^['"]|['"]$/g,'');
}
let origin;
try{const url=new URL(env.SUPABASE_URL);if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co'))throw Error();origin=url.origin;}
catch{console.error('No se encontró la URL de Supabase.');process.exit(1)}
const key=env.SUPABASE_SERVICE_ROLE_KEY;
if(!key){console.error('No se encontró la credencial del servidor.');process.exit(1)}
async function call(name,p_case,p_hold){
 const response=await fetch(`${origin}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify({p_case,p_hold}),signal:AbortSignal.timeout(20000)});
 return response.ok?{ok:true,data:await response.json()}:{ok:false,status:response.status};
}
async function pair(first,second,n){
 const a=call(first,n,true);await new Promise(resolve=>setTimeout(resolve,500));
 const b=call(second,n,false);return Promise.all([a,b]);
}
try{
 const [reviewFirst,refundSecond]=await pair('ab_adv_trial_review','ab_adv_trial_refund',1);
 if(!reviewFirst.ok||!refundSecond.ok)throw Error(`Caso 1: HTTP ${reviewFirst.status??200}/${refundSecond.status??200}`);
 const firstOk=reviewFirst.data?.updated===true&&refundSecond.data?.ok===true&&Number(refundSecond.data?.wait_seconds)>=0.5;
 console.log(`Revisión primero; reembolso posterior: ${firstOk?'bloqueo verificado':'no confirmado'} (${refundSecond.data?.wait_seconds ?? '?'} s).`);
 const [refundFirst,reviewSecond]=await pair('ab_adv_trial_refund','ab_adv_trial_review',2);
 if(!refundFirst.ok||!reviewSecond.ok)throw Error(`Caso 2: HTTP ${refundFirst.status??200}/${reviewSecond.status??200}`);
 const secondOk=refundFirst.data?.ok===true&&reviewSecond.data?.updated===false&&Number(reviewSecond.data?.wait_seconds)>=0.5;
 console.log(`Reembolso primero; revisión posterior: ${secondOk?'aprobación bloqueada':'no confirmado'} (${reviewSecond.data?.wait_seconds ?? '?'} s).`);
 if(!firstOk||!secondOk){console.log('Resultado inconcluso: no repetir antes de revisar y limpiar.');process.exitCode=1}
 else console.log('Bloqueos verificados; falta comprobar el estado final y limpiar.');
}catch(error){console.error(`${error.message}. No repetir antes de revisar y limpiar.`);process.exitCode=1}
