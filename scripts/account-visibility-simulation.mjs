// Comprueba el filtrado de productos con usuarios y datos ficticios.
import assert from 'node:assert/strict';
import {filterActiveAccountOwners} from '../src/lib/accountVisibility.js';
import {filterAvailableProducts,getSoldProductIds} from '../src/lib/soldProducts.js';
const old=process.env.ACCOUNT_LIFECYCLE_ENABLED;
let calls=[],fail=false;
const products=[{id:'p1',user_id:'activo',stock:1,publication_status:'active',publication_type:'permanent'},{id:'p2',user_id:'inactivo',stock:1,publication_status:'active',publication_type:'permanent'},{id:'p3',stock:1,publication_status:'active',publication_type:'permanent'}];
const admin={from(table){return {select(){return this},eq(){return this},async in(_column,ids){calls.push({table,ids});if(fail)return {data:null,error:{message:'fallo'}};return {data:table==='account_lifecycle'?ids.filter(id=>id==='inactivo').map(user_id=>({user_id})):products.filter(row=>ids.includes(row.id)),error:null}}}}};
try{
 delete process.env.ACCOUNT_LIFECYCLE_ENABLED;
 assert.equal((await filterActiveAccountOwners(admin,products)).length,3);assert.equal(calls.length,0);
 process.env.ACCOUNT_LIFECYCLE_ENABLED='true';
 assert.deepEqual((await filterActiveAccountOwners(admin,products)).map(row=>row.id),['p1']);
 assert.deepEqual((await filterAvailableProducts(admin,products)).map(row=>row.id),['p1']);
 assert.deepEqual([...await getSoldProductIds(admin,['p1','p2','p3'])].sort(),['p2','p3']);
 calls=[];const many=Array.from({length:205},(_,i)=>({user_id:`u${i}`}));assert.equal((await filterActiveAccountOwners(admin,many)).length,205);assert.deepEqual(calls.map(call=>call.ids.length),[100,100,5]);
 fail=true;await assert.rejects(filterActiveAccountOwners(admin,products),/account_lifecycle_unavailable/);
}finally{if(old===undefined)delete process.env.ACCOUNT_LIFECYCLE_ENABLED;else process.env.ACCOUNT_LIFECYCLE_ENABLED=old}
console.log('Visibilidad: cuentas inactivas y datos incompletos se ocultan; errores cierran el acceso.');
