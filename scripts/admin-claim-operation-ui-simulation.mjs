// Comprueba el vínculo y la consulta de una compra concreta usando respuestas ficticias.
import vm from 'node:vm';import {readFile} from 'node:fs/promises';import assert from 'node:assert/strict';
const dir=new URL('../',import.meta.url), paths={cases:'src/scripts/admin-after-sales.js',screen:'src/scripts/admin-operations.js'},id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
class E{constructor(){this.children=[];this.dataset={};this.classList={remove(){}};this.value='';this.textContent='';this.innerHTML=''}append(...a){this.children.push(...a)}replaceChildren(){this.children=[]}addEventListener(){}setAttribute(){}}
const supabase={auth:{getSession:async()=>({data:{session:{access_token:'fake'}}})}};
async function load(name,context,mocks){let mod=new vm.SourceTextModule(await readFile(new URL(paths[name],dir),'utf8'),{context});await mod.link(spec=>new vm.SyntheticModule(Object.keys(mocks[spec]),function(){for(const [k,v] of Object.entries(mocks[spec]))this.setExport(k,v)},{context}));await mod.evaluate();await new Promise(r=>setTimeout(r,20));}
let list=new E(),status=new E(),root=new E();const claim={order_id:id,status:'needs_review',kind:'exchange',reason:'Prueba',quantity:1,events:[]};
let doc={querySelector:()=>root,getElementById:id=>id==='admin-after-sales-list'?list:id==='admin-after-sales-status'?status:new E(),createElement:()=>new E()};
let context=vm.createContext({document:doc,fetch:async()=>Response.json({cases:[claim]}),Response,console,Date,String,Array,encodeURIComponent});
await load('cases',context,{'../lib/supabaseClient':{supabase},'../lib/adminPageAccess.js':{renderAdminAccessState:()=>false},'../lib/uiPendingAction.js':{beginPendingAction:()=>()=>{}}});
const link=list.children[0].children.find(x=>x.href);assert.equal(link.textContent,'Ver operación y movimientos');assert.equal(link.href,'/admin/operaciones?order='+id);
const elements={};doc={querySelector:()=>root,getElementById:id=>elements[id]??=(new E())};let requested='';
context=vm.createContext({document:doc,window:{location:{search:'?order='+id}},URLSearchParams,encodeURIComponent,console,Date,String,Array,Set,JSON,fetch:async u=>{requested=u;return Response.json({targeted:true,generated_at:'2026-01-01',summary:{},catalog_alerts:[],orders:[{kind:'order',id,items:[],anomalies:[],payment_movements:[{previous_status:'pending',next_status:'approved'}]}]})},Response});
const display={cleanText:v=>String(v??''),escapeHtml:v=>String(v??''),formatCurrency:()=>'$500',formatDateTime:()=> 'Fecha',shortId:v=>String(v).slice(0,8)};
await load('screen',context,{'../lib/supabaseClient':{supabase},'../lib/adminPageAccess.js':{renderAdminAccessState:()=>false},'../lib/displayFormat.js':display});
assert.equal(requested,'/api/admin/operations?order='+id);assert.equal(elements['admin-operations-list-title'].textContent,'Operación de la compra');assert.match(elements['admin-operations-list'].innerHTML,/Movimientos de pago \(1\)/);assert.match(elements['admin-operations-list'].innerHTML,/Pendiente → Aprobado/);
console.log('Enlace del reclamo, operación puntual y movimientos verificados.');
