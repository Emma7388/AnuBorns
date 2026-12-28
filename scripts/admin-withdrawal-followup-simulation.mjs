// Ensaya la bandeja y la API con peticiones y datos ficticios.
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const apiFile=new URL('../src/pages/api/admin/arrepentimientos.js',import.meta.url);
const uiFile=new URL('../src/scripts/admin-withdrawals.js',import.meta.url);
const rows=[{id:'p',status:'new',created_at:'2026-12-01',contact_email:'test@example.invalid',purchase_reference:'ficticia'},{id:'r',status:'reviewed',created_at:'2026-12-02',contact_email:'test@example.invalid',purchase_reference:'ficticia'}];
let filter;
const query={select(){return this},in(column,values){filter={column,values};return this},order(){return this},limit(){return Promise.resolve({data:rows,error:null})}};
const context=vm.createContext({URL,console});
const module=new vm.SourceTextModule(await readFile(apiFile,'utf8'),{context});
const mocks={
 '../../../lib/apiResponse.js':{jsonResponse:(body,status=200)=>({body,status})},
 '../../../lib/adminAuth.js':{requireAdmin:async()=>({ok:true,user:{id:'admin'}})},
 '../../../lib/supabaseServer.js':{getSupabaseAdmin:()=>({from:()=>query})},
 '../../../lib/serverRateLimit.js':{checkRateLimit:async()=>({allowed:true})},
 '../../../lib/serverRequest.js':{readJsonBody:async()=>({ok:true,data:{}})},
 '../../../lib/adminAudit.js':{writeAdminAudit:async()=>({ok:true})},
};
await module.link(s=>new vm.SyntheticModule(Object.keys(mocks[s]),function(){for(const [key,value] of Object.entries(mocks[s]))this.setExport(key,value)},{context}));
await module.evaluate();
const response=await module.namespace.GET({request:{}});
assert.equal(response.status,200);assert.deepEqual(Array.from(filter.values),['new','reviewed']);assert.equal(response.body.requests.length,2);
function element(tag='div'){return {tag,children:[],textContent:'',append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},addEventListener(){}}}
const list=element(),status=element(),rootEl=element(),refresh=element();
const selectors={'[data-admin-withdrawals]':rootEl,'[data-admin-withdrawals-list]':list,'[data-admin-withdrawals-status]':status,'[data-admin-withdrawals-refresh]':refresh};
const uiContext=vm.createContext({document:{querySelector:s=>selectors[s],createElement:element},fetch:async()=>({ok:true,json:async()=>({requests:rows})}),Date,console});
const ui=new vm.SourceTextModule(await readFile(uiFile,'utf8'),{context:uiContext});
const uiMocks={'../lib/supabaseClient':{supabase:{auth:{getSession:async()=>({data:{session:{access_token:'ficticio'}}})}}},'../lib/adminPageAccess.js':{renderAdminAccessState:()=>false}};
await ui.link(s=>new vm.SyntheticModule(Object.keys(uiMocks[s]),function(){for(const [key,value] of Object.entries(uiMocks[s]))this.setExport(key,value)},{context:uiContext}));
await ui.evaluate();await new Promise(resolve=>setTimeout(resolve,50));
assert.equal(list.children.length,2);
assert.ok(list.children[0].children.some(child=>child.tag==='button'));
assert.ok(!list.children[1].children.some(child=>child.tag==='button'));
assert.ok(list.children[1].children.some(child=>child.textContent.includes('gestión aún no confirmada')));
console.log('Solicitudes públicas revisadas permanecen visibles hasta su resolución.');
