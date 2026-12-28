// Dos solicitudes simultáneas a un esquema ficticio; nunca se imprimen claves.
import {readFile} from 'node:fs/promises';
const raw=await readFile(new URL('../.env.local', import.meta.url),'utf8');
const env={};
for(const line of raw.split(/\r?\n/)){
 const m=line.match(/^\s*(?:export\s+)?(SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY)\s*=(.*)$/);
 if(m)env[m[1]]=m[2].trim().replace(/^['"]|['"]$/g,'');
}
let origin;
try{const url=new URL(env.SUPABASE_URL);if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co'))throw Error();origin=url.origin}
catch{console.error('Falta la URL de Supabase.');process.exit(1)}
const key=env.SUPABASE_SERVICE_ROLE_KEY;
if(!key){console.error('Falta la credencial del servidor.');process.exit(1)}
async function call(name){
 const r=await fetch(`${origin}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(20000)});
 return r.ok?{ok:true,data:await r.json()}:{ok:false,status:r.status};
}
try{
 const a=call('ab_adv_trial_hold_and_reserve');
 await new Promise(resolve=>setTimeout(resolve,600));
 const [first,second]=await Promise.all([a,call('ab_adv_trial_competing_reservation')]);
 if(!first.ok||!second.ok)throw Error(`HTTP ${first.status??200}/${second.status??200}`);
 const wait=Number(second.data?.wait_seconds);
 const passed=first.data==='reserved'&&second.data?.result==='advertisement_not_payable'&&Number.isFinite(wait)&&wait>=0.5;
 console.log(`Primera reserva: ${first.data==='reserved'?'registrada':'no confirmada'}.`);
 console.log(`Segunda reserva: ${passed?'bloqueada':'no confirmada'}; espera ${Number.isFinite(wait)?wait:'desconocida'} s.`);
 console.log(passed?'Concurrencia verificada; falta limpiar el ensayo.':'Resultado inconcluso; no repetir antes de revisar y limpiar.');
 if(!passed)process.exitCode=1;
}catch(error){console.error(`${error.message}. No repetir antes de revisar y limpiar.`);process.exitCode=1}
