// Comprueba el flujo real de los botones con reclamos ficticios y sin ejecutar pagos.
import vm from 'node:vm';import {readFile} from 'node:fs/promises';import assert from 'node:assert/strict';
const source=await readFile(new URL('../src/scripts/after-sales.js',import.meta.url),'utf8');
async function run(withClaim){
 let click,quoteCalls=0,scrolled=false,focused=false,mutationCount=0;
 class Element{constructor(){this.dataset={};this.classList={remove(){},add(){}};this.children=[];this._text='';this.hidden=true;}get textContent(){return this._text}set textContent(v){this._text=v;mutationCount++}append(...nodes){this.children.push(...nodes)}replaceChildren(...nodes){this.children=nodes}setAttribute(){}querySelector(){return null}querySelectorAll(){return this.children}scrollIntoView(){scrolled=true}focus(){focused=true}closest(selector){return selector==='[data-after-sales-refund]'?this:null}}
 Element.prototype.addEventListener=function(){};
 class Button extends Element{};class Dialog extends Element{showModal(){this.open=true}close(){this.open=false}};class Form extends Element{};
 const list=new Element(),msg=new Element(),stock=new Element(),panel=new Element();panel.getAttribute=()=> 'seller';panel.querySelector=s=>s==='[data-after-sales-cases]'?list:s==='[data-after-sales-message]'?msg:s==='[data-after-sales-stock]'?stock:null;
 const sale=new Button();sale.dataset.afterSalesRefund='order1';const dlg=new Dialog(),form=new Form();form.querySelector=()=>null;
 const document={querySelector:s=>s==='[data-after-sales-panel]'?panel:s==='[data-after-sales-refund-dialog]'?dlg:s==='[data-after-sales-refund-form]'?form:null,querySelectorAll:s=>s==='[data-after-sales-refund]'?[sale]:[],createElement:()=>new Element(),createTextNode:t=>({textContent:t}),addEventListener:(name,fn)=>{if(name==='click')click=fn},getElementById:()=>null};
 const claim={id:'case1',order_id:'order1',role:'seller',kind:'exchange',status:'needs_review',item_name:'Producto',reason:'Motivo',quantity:1};
 const fetch=async url=>{if(String(url).includes('after-sales-refunds')){quoteCalls++;return Response.json({amount:500,currency:'ARS'})}if(String(url).includes('view=stock'))return Response.json({holds:[]});return Response.json({cases:withClaim?[claim]:[]})};
 const context=vm.createContext({document,Element,HTMLButtonElement:Button,HTMLDialogElement:Dialog,HTMLFormElement:Form,HTMLSelectElement:class{},MutationObserver:class{observe(){}},fetch,Response,URL,console,Date,Set,Array,String,Number,JSON,encodeURIComponent});
 const mod=new vm.SourceTextModule(source,{context});await mod.link(spec=>{const ex=spec.includes('uiPendingAction')?{beginPendingAction:()=>()=>{}}:{supabase:{auth:{getSession:async()=>({data:{session:{access_token:'fake'}}})}}};return new vm.SyntheticModule(Object.keys(ex),function(){for(const [k,v] of Object.entries(ex))this.setExport(k,v)},{context})});await mod.evaluate();await new Promise(r=>setTimeout(r,15));
 assert.equal(sale.textContent,withClaim?'Revisar reclamo':'Reembolsar compra');const before=mutationCount;
 click({target:sale});await new Promise(r=>setTimeout(r,15));
 if(withClaim){assert.equal(quoteCalls,0);assert.equal(scrolled,true);assert.equal(focused,true);assert.match(msg.textContent,/reclamo en curso/)}else{assert.equal(quoteCalls,1);assert.equal(dlg.open,true)}
 return {before};
}
await run(true);await run(false);console.log('Reclamo abierto: revisión sin iniciar pago; venta sin reclamo: modal disponible.');
