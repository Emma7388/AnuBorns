// Ensaya la API y la confirmación con usuarios ficticios y sin conexiones.
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const dir=new URL('../src/',import.meta.url);
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',target='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',adminId='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const env={ACCOUNT_LIFECYCLE_ENABLED:'false'};
const state={body:{id,action:'deactivate'},allowed:true,actor:adminId,entry:{user_id:target,kind:'account',status:'reviewed'},configured:false,audit:true,outcome:'deactivated',rpcCalls:0};
const query={select(){return this},eq(){return this},maybeSingle:async()=>({data:state.entry,error:null})};
const admin={from:()=>query,auth:{admin:{getUserById:async id=>({data:{user:{id}},error:null})}},rpc:async()=>{state.rpcCalls++;return {data:state.outcome,error:null}}};
const mocks={
 '../../../lib/apiResponse.js':{jsonResponse:(body,status=200)=>({body,status})},
 '../../../lib/adminAuth.js':{requireAdmin:async()=>state.allowed?{ok:true,user:{id:state.actor}}:{ok:false,error:'No autorizado',status:403},isConfiguredAdmin:()=>state.configured},
 '../../../lib/adminAudit.js':{writeAdminAudit:async()=>({ok:state.audit})},
 '../../../lib/serverRequest.js':{readJsonBody:async()=>({ok:true,data:state.body})},
 '../../../lib/serverRateLimit.js':{checkRateLimit:async()=>({allowed:true})},
 '../../../lib/supabaseServer.js':{getSupabaseAdmin:()=>admin},
};
const context=vm.createContext({URL,console,process:{env}});
const mod=new vm.SourceTextModule(await readFile(new URL('pages/api/admin/solicitudes-baja.js',dir),'utf8'),{context});
await mod.link(name=>new vm.SyntheticModule(Object.keys(mocks[name]),function(){for(const [k,v] of Object.entries(mocks[name]))this.setExport(k,v)},{context}));await mod.evaluate();
const post=()=>mod.namespace.POST({request:{url:'http://local.invalid/'}});
assert.equal((await post()).status,404);assert.equal(state.rpcCalls,0);
env.ACCOUNT_LIFECYCLE_ENABLED='true';state.allowed=false;assert.equal((await post()).status,403);state.allowed=true;
state.entry={user_id:target,kind:'advertising'};assert.equal((await post()).status,404);
state.entry={user_id:target,kind:'account',status:'reviewed'};state.actor=target;assert.equal((await post()).status,404);state.actor=adminId;
state.configured=true;assert.equal((await post()).status,409);state.configured=false;
state.audit=false;assert.equal((await post()).status,503);assert.equal(state.rpcCalls,0);state.audit=true;
state.outcome='needs_review';assert.equal((await post()).status,409);
state.outcome='deactivated';let result=await post();assert.equal(result.status,200);assert.equal(result.body.status,'deactivated');
state.outcome='already_completed';result=await post();assert.equal(result.status,200);
state.body.action='other';assert.equal((await post()).status,400);

function element(tag='div'){return {tag,children:[],textContent:'',handlers:{},hidden:false,append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},addEventListener(name,fn){this.handlers[name]=fn},setAttribute(){}}}
const list=element(),message=element(),rootEl=element(),refresh=element();
const selectors={'[data-admin-service-cancellations]':rootEl,'[data-admin-service-cancellations-list]':list,'[data-admin-service-cancellations-status]':message,'[data-admin-service-cancellations-refresh]':refresh};
let posted;
const uiContext=vm.createContext({document:{querySelector:s=>selectors[s],createElement:element},fetch:async (_url,options)=>{if(options?.method==='POST'){posted=JSON.parse(options.body);return {ok:true,json:async()=>({ok:true})}}return {ok:true,json:async()=>({readinessEnabled:true,requests:[{id,user_id:target,kind:'account',status:'reviewed',created_at:'2026-12-01'}]})}},Date,console,JSON,encodeURIComponent});
const uiMocks={'../lib/supabaseClient.js':{supabase:{auth:{getSession:async()=>({data:{session:{access_token:'ficticio'}}})}}},'../lib/adminPageAccess.js':{renderAdminAccessState:()=>false}};
const ui=new vm.SourceTextModule(await readFile(new URL('scripts/admin-service-cancellations.js',dir),'utf8'),{context:uiContext});
await ui.link(name=>new vm.SyntheticModule(Object.keys(uiMocks[name]),function(){for(const [k,v] of Object.entries(uiMocks[name]))this.setExport(k,v)},{context:uiContext}));await ui.evaluate();await new Promise(resolve=>setTimeout(resolve,30));
let card=list.children[0],button=card.children.find(x=>x.textContent==='Dar de baja'),confirmation=card.children.find(x=>x.tag==='div');
assert.ok(button);assert.equal(confirmation.hidden,true);button.handlers.click();assert.equal(confirmation.hidden,false);assert.equal(posted,undefined);
confirmation.children.find(x=>x.textContent==='Cancelar').handlers.click();assert.equal(confirmation.hidden,true);
button.handlers.click();await confirmation.children.find(x=>x.textContent==='Confirmar baja').handlers.click();assert.equal(posted.action,'deactivate');assert.equal(posted.id,id);
console.log('Baja administrativa: permisos, confirmación explícita, reintentos y errores verificados.');
