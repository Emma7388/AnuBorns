// Prueba la bandeja con solicitudes ficticias, sin red ni acceso a Supabase.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const apiFile=new URL('../src/pages/api/admin/solicitudes-baja.js',import.meta.url);
const uiFile=new URL('../src/scripts/admin-service-cancellations.js',import.meta.url);
const rows = [{id:'p',kind:'account',status:'pending',user_id:'ficticio',created_at:'2026-12-01'}, {id:'r',kind:'account',status:'reviewed',user_id:'ficticio',created_at:'2026-12-02'}];
let filter;
const query = {select(){return this},in(column,values){filter={column,values};return this},order(){return this},limit(){return Promise.resolve({data:rows,error:null})}};
const apiContext=vm.createContext({URL,console,process:{env:{}}});
const api=new vm.SourceTextModule(await readFile(apiFile,'utf8'),{context:apiContext});
const apiMocks={
  '../../../lib/apiResponse.js':{jsonResponse:(body,status=200)=>({body,status})},
  '../../../lib/adminAuth.js':{requireAdmin:async()=>({ok:true,user:{id:'admin'}}),isConfiguredAdmin:()=>false},
  '../../../lib/adminAudit.js':{writeAdminAudit:async()=>({ok:true})},
  '../../../lib/serverRequest.js':{readJsonBody:async()=>({ok:true,data:{}})},
  '../../../lib/serverRateLimit.js':{checkRateLimit:async()=>({allowed:true})},
  '../../../lib/supabaseServer.js':{getSupabaseAdmin:()=>({from:()=>query})},
};
await api.link(specifier=>new vm.SyntheticModule(Object.keys(apiMocks[specifier]),function(){for(const [key,value] of Object.entries(apiMocks[specifier]))this.setExport(key,value)}, {context:apiContext}));
await api.evaluate();
const response=await api.namespace.GET({request:{url:"http://local.invalid/"}});
assert.equal(response.status,200);
assert.deepEqual(Array.from(filter.values),['pending','reviewed']);
assert.equal(response.body.requests.length,2);

function element(tag='div') { return {tag,children:[],textContent:'',append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},addEventListener(){}}; }
const list=element(),status=element(),rootEl=element(),refresh=element();
const selectors={'[data-admin-service-cancellations]':rootEl,'[data-admin-service-cancellations-list]':list,'[data-admin-service-cancellations-status]':status,'[data-admin-service-cancellations-refresh]':refresh};
const uiContext=vm.createContext({document:{querySelector:s=>selectors[s],createElement:element},fetch:async()=>({ok:true,json:async()=>({requests:rows})}),Date,console});
const ui=new vm.SourceTextModule(await readFile(uiFile,'utf8'),{context:uiContext});
const uiMocks={'../lib/supabaseClient.js':{supabase:{auth:{getSession:async()=>({data:{session:{access_token:'ficticio'}}})}}},'../lib/adminPageAccess.js':{renderAdminAccessState:()=>false}};
await ui.link(specifier=>new vm.SyntheticModule(Object.keys(uiMocks[specifier]),function(){for(const [key,value] of Object.entries(uiMocks[specifier]))this.setExport(key,value)}, {context:uiContext}));
await ui.evaluate();
await new Promise(resolve=>setTimeout(resolve,50));
assert.equal(list.children.length,2);
assert.ok(list.children[0].children.some(child=>child.tag==='button'));
assert.ok(!list.children[1].children.some(child=>child.tag==='button'));
assert.ok(list.children[1].children.some(child=>child.textContent.includes('baja aún no confirmada')));
console.log('Bandeja: conserva solicitudes revisadas y distingue bajas no confirmadas.');
