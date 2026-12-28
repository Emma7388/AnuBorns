// Ejecuta solo funciones temporales; no expone las credenciales del servidor.
import {readFile} from 'node:fs/promises';
const raw=await readFile(new URL('../.env.local',import.meta.url),'utf8');
const env={};
for(const line of raw.split(/\r?\n/)){const match=line.match(/^\s*(?:export\s+)?(SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY)\s*=(.*)$/);if(match)env[match[1]]=match[2].trim().replace(/^['"]|['"]$/g,'');}
let origin;
try{const url=new URL(env.SUPABASE_URL);if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co'))throw Error();origin=url.origin;}
catch{console.error('Falta una URL de Supabase válida.');process.exit(1);}
if(!env.SUPABASE_SERVICE_ROLE_KEY){console.error('Falta la credencial de servidor en el entorno local.');process.exit(1);}
async function call(name){const r=await fetch(`${origin}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(20000)});return r.ok?{ok:true,data:await r.json()}:{ok:false,status:r.status};}
async function pair(first,second){const a=call(first);await new Promise(resolve=>setTimeout(resolve,1000));return Promise.all([a,call(second)]);}
try{
 const [claim,closing]=await pair('ab_account_refund_first','ab_account_refund_close_second');
 if(!claim.ok||!closing.ok)throw Error(`Ensayo de reclamo: HTTP ${claim.status??200}/${closing.status??200}`);
 const first=claim.data==='prepared'&&closing.data?.result==='needs_review'&&Number(closing.data?.wait_seconds)>=1;
 console.log(`Reembolso primero; baja en revisión: ${first?'sí':'no confirmado'}. Espera: ${closing.data?.wait_seconds??'desconocida'} s.`);
 if(!first)throw Error('El primer escenario no quedó confirmado');
 const [closed,caseAfter]=await pair('ab_account_refund_close_first','ab_account_refund_second');
 if(!closed.ok||!caseAfter.ok)throw Error(`Ensayo de baja: HTTP ${closed.status??200}/${caseAfter.status??200}`);
 const second=closed.data==='deactivated'&&caseAfter.data?.result==='account_not_available'&&Number(caseAfter.data?.wait_seconds)>=1;
 console.log(`Baja primero; reembolso nuevo bloqueado: ${second?'sí':'no confirmado'}. Espera: ${caseAfter.data?.wait_seconds??'desconocida'} s.`);
 if(!second)throw Error('El segundo escenario no quedó confirmado');
 console.log('Bloqueos verificados; falta comprobar el estado final y limpiar.');
}catch(error){console.error(`${error.message}. No repetir sin revisar y limpiar.`);process.exitCode=1;}
