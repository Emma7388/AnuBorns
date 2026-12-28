// Prueba la API candidata con identidades y base ficticias, sin red.
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const env={ACCOUNT_LIFECYCLE_ENABLED:'false'};
let state={auth:true,allowed:true,row:null,dbError:null,rpc:'reactivated',calls:[]};
const admin={from(){return {select(){return this},eq(_column,value){state.calls.push({type:'read',actor:value});return this},maybeSingle:async()=>({data:state.row,error:state.dbError})}},rpc:async(name,args)=>{state.calls.push({type:'rpc',name,args});return {data:state.rpc,error:state.dbError}}};
const context=vm.createContext({Request,Response,Date,console,process:{env}});
const mocks={
 '../../lib/apiResponse.js':{jsonResponse:(data,status=200)=>Response.json(data,{status})},
 '../../lib/supabaseServer.js':{getSupabaseAdmin:()=>admin},
 '../../lib/serverAuth.js':{getAccountRecoveryUser:async()=>state.auth?{ok:true,user:{id:'dueño-ficticio'}}:{ok:false,status:403,error:'No autorizado'}},
 '../../lib/serverRateLimit.js':{checkRateLimit:async()=>({allowed:state.allowed})},
 '../../lib/serverRequest.js':{readJsonBody:async request=>({ok:true,data:await request.json()})},
};
const mod=new vm.SourceTextModule(await readFile(new URL('../src/pages/api/account-recovery.js',import.meta.url),'utf8'),{context});
await mod.link(specifier=>new vm.SyntheticModule(Object.keys(mocks[specifier]),function(){for(const [key,value] of Object.entries(mocks[specifier]))this.setExport(key,value)},{context}));
await mod.evaluate();
const get=()=>mod.namespace.GET({request:new Request('http://local.invalid/')});
const post=body=>mod.namespace.POST({request:new Request('http://local.invalid/',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
assert.equal((await get()).status,404);assert.equal(state.calls.length,0);
env.ACCOUNT_LIFECYCLE_ENABLED='true';state.auth=false;assert.equal((await get()).status,403);
state.auth=true;state.allowed=false;assert.equal((await post({confirm:true})).status,429);assert.equal(state.calls.length,0);
state.allowed=true;state.row={status:'inactive',recover_until:new Date(Date.now()+60000).toISOString()};
let response=await get();assert.equal((await response.json()).status,'inactive');
assert.equal((await post({confirm:false})).status,400);assert.equal(state.calls.filter(x=>x.type==='rpc').length,0);
response=await post({confirm:true,userId:'intruso'});assert.equal(response.status,200);assert.equal(state.calls.at(-1).args.p_actor,'dueño-ficticio');
state.rpc='expired';assert.equal((await post({confirm:true})).status,409);
state.rpc='blocked';assert.equal((await post({confirm:true})).status,403);
state.dbError={message:'ficticio'};assert.equal((await get()).status,503);assert.equal((await post({confirm:true})).status,503);
console.log('Recuperación API: sesión, confirmación, actor, vencimiento y errores verificados.');
