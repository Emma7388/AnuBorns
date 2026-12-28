// Ensaya autorización, datos y presentación administrativa con datos ficticios.
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const apiFile=new URL('../src/pages/api/admin/solicitudes-baja.js',import.meta.url), uiFile=new URL('../src/scripts/admin-service-cancellations.js',import.meta.url), id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const env={ACCOUNT_LIFECYCLE_ENABLED:'false'};
let state={allowed:true,entry:{user_id:'actor-ficticio',kind:'account'},error:null,calls:[]};
const admin={from(){return {select(){return this},eq(){return this},in(){return this},order(){return this},limit:async()=>({data:[],error:null}),maybeSingle:async()=>({data:state.entry,error:state.error})}},auth:{admin:{getUserById:async actor=>({data:{user:{id:actor}},error:null})}},rpc:async(name,args)=>{state.calls.push({name,args});return {data:{compras_pendientes:1},error:state.error}}};
const context=vm.createContext({URL,Request,Response,Date,console,process:{env}});
const mocks={'../../../lib/apiResponse.js':{jsonResponse:(body,status=200)=>Response.json(body,{status})},'../../../lib/adminAuth.js':{requireAdmin:async()=>state.allowed?{ok:true,user:{id:'admin'}}:{ok:false,error:'No autorizado',status:403},isConfiguredAdmin:()=>false},'../../../lib/adminAudit.js':{writeAdminAudit:async()=>({ok:true})},'../../../lib/serverRequest.js':{readJsonBody:async()=>({ok:true,data:{}})},'../../../lib/serverRateLimit.js':{checkRateLimit:async()=>({allowed:true})},'../../../lib/supabaseServer.js':{getSupabaseAdmin:()=>admin}};
const api=new vm.SourceTextModule(await readFile(apiFile,'utf8'),{context});
await api.link(s=>new vm.SyntheticModule(Object.keys(mocks[s]),function(){for(const [k,v] of Object.entries(mocks[s]))this.setExport(k,v)},{context}));await api.evaluate();
const get=query=>api.namespace.GET({request:new Request(`http://local.invalid/${query}`)});
let response=await get(`?readiness=${id}`);assert.equal(response.status,404);assert.equal(state.calls.length,0);
env.ACCOUNT_LIFECYCLE_ENABLED='true';state.allowed=false;assert.equal((await get(`?readiness=${id}`)).status,403);
state.allowed=true;assert.equal((await get('?readiness=no')).status,400);
state.entry={user_id:'actor-ficticio',kind:'advertising'};assert.equal((await get(`?readiness=${id}`)).status,404);
state.entry={user_id:'actor-ficticio',kind:'account'};response=await get(`?readiness=${id}&userId=intruso`);assert.equal(response.status,200);assert.equal(state.calls.at(-1).args.p_actor,'actor-ficticio');
state.error={message:'fallo'};assert.equal((await get(`?readiness=${id}`)).status,503);

function element(tag='div'){return {tag,children:[],textContent:'',handlers:{},append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},addEventListener(name,handler){this.handlers[name]=handler},setAttribute(){}}}
const list=element(),message=element(),rootEl=element(),refresh=element();
const selectors={'[data-admin-service-cancellations]':rootEl,'[data-admin-service-cancellations-list]':list,'[data-admin-service-cancellations-status]':message,'[data-admin-service-cancellations-refresh]':refresh};
const uiContext=vm.createContext({document:{querySelector:s=>selectors[s],createElement:element},fetch:async url=>({ok:true,json:async()=>String(url).includes('readiness=')?{readiness:{compras_pendientes:1,administrador_en_base:false},configuredAdmin:false}:{readinessEnabled:true,requests:[{id,kind:'account',status:'pending',user_id:'ficticio',created_at:'2026-12-01'}]}}),Date,console,encodeURIComponent});
const uiMocks={'../lib/supabaseClient.js':{supabase:{auth:{getSession:async()=>({data:{session:{access_token:'ficticio'}}})}}},'../lib/adminPageAccess.js':{renderAdminAccessState:()=>false}};
const ui=new vm.SourceTextModule(await readFile(uiFile,'utf8'),{context:uiContext});
await ui.link(s=>new vm.SyntheticModule(Object.keys(uiMocks[s]),function(){for(const [k,v] of Object.entries(uiMocks[s]))this.setExport(k,v)},{context:uiContext}));await ui.evaluate();await new Promise(resolve=>setTimeout(resolve,30));
const button=list.children[0].children.find(child=>child.tag==='button'&&child.textContent==='Comprobar operaciones');assert.ok(button);await button.handlers.click();
assert.ok(list.children[0].children.some(child=>child.textContent.includes('Compras: 1')&&child.textContent.includes('no confirma la baja')));
console.log('Diagnóstico administrativo: permisos, identidad, errores y presentación verificados.');
