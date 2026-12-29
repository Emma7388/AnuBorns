// Simula la acción con Web Share, portapapeles y copia manual sin enviar mensajes.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../src/scripts/share-product.js',import.meta.url),'utf8');
async function scenario(kind){
  let handler,shared=null,copied=null,focused=false,selected=false;
  class Button {constructor(){this.dataset={shareProduct:'/producto/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',shareTitle:'Producto de prueba'}}closest(){return box}addEventListener(_,fn){handler=fn}}
  class Input {constructor(){this.value='';this.classes=new Set(['ab-is-hidden']);this.classList={add:x=>this.classes.add(x),remove:x=>this.classes.delete(x)}}focus(){focused=true}select(){selected=true}}
  const input=new Input(),status={textContent:''};const box={querySelector:s=>s==='[data-share-status]'?status:input};const button=new Button();
  const navigator={};if(kind==='share')navigator.share=async data=>{shared=data};if(kind==='cancel')navigator.share=async()=>{throw Object.assign(new Error(),{name:'AbortError'})};if(kind==='clipboard'||kind==='cancel')navigator.clipboard={writeText:async text=>{copied=text}};
  const document={querySelector:()=>button,addEventListener(){}};const window={location:{origin:'https://ejemplo.invalid'}};
  const ctx=vm.createContext({document,window,navigator,HTMLButtonElement:Button,HTMLInputElement:Input,URL,String,Error});
  const module=new vm.SourceTextModule(source,{context:ctx});await module.link(()=>{});await module.evaluate();await handler();
  return {shared,copied,status,input,focused,selected};
}
const url='https://ejemplo.invalid/producto/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let r=await scenario('share');assert.equal(r.shared.url,url);assert.equal(r.copied,null);
r=await scenario('clipboard');assert.equal(r.copied,url);assert.equal(r.status.textContent,'Enlace copiado.');
r=await scenario('cancel');assert.equal(r.copied,null);assert.equal(r.status.textContent,'');
r=await scenario('manual');assert.equal(r.input.value,url);assert.equal(r.input.classes.has('ab-is-hidden'),false);assert.equal(r.focused,true);assert.equal(r.selected,true);
console.log('Compartir: menú nativo, copia, cancelación y copia manual verificados.');
