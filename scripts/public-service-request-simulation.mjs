// Ensayos de recepción pública sin sesiones ni acceso a datos reales.
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {validateWithdrawalInput} from '../src/lib/withdrawalInput.js';
const root=new URL('../',import.meta.url);
const purchase=validateWithdrawalInput({email:' Test@example.com ',reference:'Compra 1'});
assert.equal(purchase.value.kind,'purchase');
assert.equal(purchase.value.email,'test@example.com');
for(const value of ['Cuenta','Publicidad'])assert.equal(validateWithdrawalInput({kind:'service',email:'a@example.com',reference:value}).ok,true);
assert.equal(validateWithdrawalInput({kind:'service',email:'a@example.com',reference:'otra'}).ok,false);
assert.equal(validateWithdrawalInput({kind:'otro',email:'a@example.com',reference:'Cuenta'}).ok,false);
let rows=[],fail=false,allowed=true;
const context=vm.createContext({Request,Response,console});
const mocks={
 'node:crypto':{randomUUID},
 '../../lib/apiResponse.js':{jsonResponse:(body,status=200)=>Response.json(body,{status})},
 '../../lib/serverRequest.js':{readJsonBody:async request=>({ok:true,data:await request.json()})},
 '../../lib/serverRateLimit.js':{checkRateLimit:async()=>({allowed})},
 '../../lib/supabaseServer.js':{getSupabaseAdmin:()=>({from:()=>({insert:async row=>{rows.push(row);return {error:fail?{}:null}}})})},
 '../../lib/withdrawalInput.js':{validateWithdrawalInput},
};
const api=new vm.SourceTextModule(await readFile(new URL('src/pages/api/arrepentimiento.js',root),'utf8'),{context});
await api.link(s=>new vm.SyntheticModule(Object.keys(mocks[s]),function(){for(const [key,value] of Object.entries(mocks[s]))this.setExport(key,value)},{context}));
await api.evaluate();
const send=body=>api.namespace.POST({request:new Request('http://local.invalid/',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
let response=await send({kind:'service',email:'a@example.com',reference:'Publicidad'});
assert.equal(response.status,201);assert.equal(rows[0].request_kind,'service');assert.equal((await response.json()).code,rows[0].id);
rows=[];response=await send({email:'a@example.com',reference:'Compra 1'});assert.equal(response.status,201);assert.equal(rows[0].request_kind,'purchase');
rows=[];response=await send({kind:'service',email:'a@example.com',reference:'intruso'});assert.equal(response.status,400);assert.equal(rows.length,0);
fail=true;response=await send({kind:'service',email:'a@example.com',reference:'Cuenta'});assert.equal(response.status,503);assert.equal((await response.json()).code,undefined);
allowed=false;rows=[];response=await send({kind:'service',email:'a@example.com',reference:'Cuenta'});assert.equal(response.status,429);assert.equal(rows.length,0);
// Comprueba que el formulario envíe el tipo correcto y muestre la constancia.
let submitHandler, sent;
const message={textContent:''}, button={disabled:false};
const form={dataset:{withdrawalKind:'service'},addEventListener:(type,handler)=>{if(type==='submit')submitHandler=handler},querySelector:()=>button,reset(){}};
const uiContext=vm.createContext({document:{querySelector:s=>s==='[data-withdrawal-form]'?form:message},FormData:class{get(name){return {email:'a@example.com',reference:'Cuenta',detail:''}[name]}},fetch:async(_url,options)=>{sent=JSON.parse(options.body);return {ok:true,json:async()=>({code:'constancia-ficticia'})}},console});
const formModule=new vm.SourceTextModule(await readFile(new URL('src/scripts/public-withdrawal.js',root),'utf8'),{context:uiContext});
await formModule.link(()=>{throw Error('El formulario no debe importar módulos')});await formModule.evaluate();
await submitHandler({preventDefault(){}});
assert.equal(sent.kind,'service');assert.equal(sent.reference,'Cuenta');assert.match(message.textContent,/constancia-ficticia/);assert.equal(button.disabled,false);
const page=await readFile(new URL('src/pages/arrepentimiento/servicio.astro',root),'utf8');
const menu=await readFile(new URL('src/pages/arrepentimiento.astro',root),'utf8');
assert.match(page,/data-withdrawal-kind="service"/);assert.match(menu,/href="\/arrepentimiento\/servicio"/);
// Comprueba la identificación de solicitudes en la bandeja administrativa.
function element(tag='div'){return {tag,children:[],textContent:'',append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},addEventListener(){}}}
const list=element(),adminMessage=element(),adminRoot=element(),refresh=element();
const selectors={'[data-admin-withdrawals]':adminRoot,'[data-admin-withdrawals-list]':list,'[data-admin-withdrawals-status]':adminMessage,'[data-admin-withdrawals-refresh]':refresh};
const adminContext=vm.createContext({document:{querySelector:s=>selectors[s],createElement:element},fetch:async()=>({ok:true,json:async()=>({requests:[{id:'ficticio',status:'new',request_kind:'service',contact_email:'a@example.invalid',purchase_reference:'Publicidad',created_at:'2026-12-01'}]})}),Date,console});
const adminModule=new vm.SourceTextModule(await readFile(new URL('src/scripts/admin-withdrawals.js',root),'utf8'),{context:adminContext});
const adminMocks={'../lib/supabaseClient':{supabase:{auth:{getSession:async()=>({data:{session:{access_token:'ficticio'}}})}}},'../lib/adminPageAccess.js':{renderAdminAccessState:()=>false}};
await adminModule.link(s=>new vm.SyntheticModule(Object.keys(adminMocks[s]),function(){for(const [key,value] of Object.entries(adminMocks[s]))this.setExport(key,value)},{context:adminContext}));
await adminModule.evaluate();await new Promise(resolve=>setTimeout(resolve,30));
assert.equal(list.children.length,1);assert.ok(list.children[0].children.some(child=>child.textContent==='Baja de servicio: Publicidad'));
console.log('Solicitud pública y bandeja verificadas con datos ficticios.');
