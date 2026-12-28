// Ejercita el checkout aislado sin cuentas, datos ni pagos reales.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
let mode='inactive';
const product={id:'producto',user_id:'vendedor',stock:1,publication_status:'active',publication_type:'permanent',price:10,currency:'ARS',delivery_methods:['pickup']};
const mocks={
  './checkoutPendingOrders.js':{cancelAbandonedCheckoutOrdersForProducts:async()=>({ok:true})},
  './productLocation.js':{getShippingRateForLocation:()=>0,normalizeProductLocations:()=>[]},
  './accountVisibility.js':{filterActiveAccountOwners:async (_admin, rows)=>{if(mode==='error')throw Error('failed');return mode==='inactive'?[]:rows;}},
};
const context=vm.createContext({console,Date,Map,Set,Number,String,Array,Boolean,Math});
const module=new vm.SourceTextModule(await readFile(new URL('../src/lib/checkoutServer.js',import.meta.url),'utf8'),{context});
await module.link(name=>new vm.SyntheticModule(Object.keys(mocks[name]),function(){for(const [k,v] of Object.entries(mocks[name]))this.setExport(k,v)},{context}));
await module.evaluate();
const admin={from(){return {select(){return this},in:async()=>({data:[product],error:null})}}};
const run=()=>module.namespace.buildCheckoutContext(admin,{rawItems:[{product_id:'producto',qty:1}]});
let result=await run();assert.equal(result.ok,false);assert.equal(result.status,400);
mode='error';result=await run();assert.equal(result.ok,false);assert.equal(result.status,503);
mode='active';result=await run();assert.equal(result.ok,true);assert.equal(result.totalAmount,10);
console.log('Checkout: vendedor inactivo y error de consulta bloqueados; cuenta activa permitida.');
