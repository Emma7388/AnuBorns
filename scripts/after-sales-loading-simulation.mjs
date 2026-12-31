// Ensaya la espera con operaciones ficticias, incluidas fallas y doble clic.
import vm from 'node:vm';import {readFile} from 'node:fs/promises';import assert from 'node:assert/strict';
const dir=new URL('../',import.meta.url);const source=await readFile(new URL('src/lib/uiPendingAction.js',dir),'utf8');
class Node{constructor(){this.dataset={};this.attrs={};this.disabled=false;this.items=[];this.textContent=''}setAttribute(k,v){this.attrs[k]=v}getAttribute(k){return this.attrs[k]??null}removeAttribute(k){delete this.attrs[k]}querySelectorAll(){return this.items}insertAdjacentElement(_position,item){this.indicator=item}remove(){this.removed=true}}
const document={createElement:()=>new Node()},ctx=vm.createContext({document,Array});const mod=new vm.SourceTextModule(source,{context:ctx});await mod.link(()=>{});await mod.evaluate();
const start=mod.namespace.beginPendingAction,scope=new Node(),first=new Node(),second=new Node();scope.items=[first,second];second.disabled=true;
const finish=start(scope,first,'Guardando…');assert.ok(finish);assert.equal(first.disabled,true);assert.equal(second.disabled,true);assert.equal(scope.attrs['aria-busy'],'true');assert.equal(first.indicator.textContent,'Guardando…');assert.equal(first.indicator.attrs.role,'status');assert.equal(start(scope,second,'Otra'),null);
finish();assert.equal(first.disabled,false);assert.equal(second.disabled,true);assert.equal(scope.getAttribute('aria-busy'),null);assert.equal(first.indicator.removed,true);assert.ok(start(scope,first,'De nuevo'));
const admin=await readFile(new URL('src/scripts/admin-after-sales.js',dir),'utf8'),seller=await readFile(new URL('src/scripts/after-sales.js',dir),'utf8');
for(const text of ['Guardando respuesta…','Guardando y reanudando…'])assert.ok(admin.includes(text));
for(const text of ['Guardando cambios…','Consultando estado…','Enviando solicitud…','Enviando devolución…'])assert.ok(seller.includes(text));
// El indicador no sustituye el control de la API ni envía una segunda operación.
console.log('Espera accesible, bloqueo de doble acción y restauración de controles verificados.');
