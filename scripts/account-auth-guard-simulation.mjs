// Verifica el control de API con respuestas ficticias y sin llamadas externas.
import assert from 'node:assert/strict';
const recovery=true;
const {getAuthenticatedUser,getAccountRecoveryUser}=await import('../src/lib/serverAuth.js');
const original=process.env.ACCOUNT_LIFECYCLE_ENABLED;
let lifecycle=null, failure=null, control=null, controlError=null, calls=[];
const admin={auth:{getUser:async()=>({data:{user:{id:'ficticio'}},error:null})},from(table){
 calls.push(table);return {select(){return this},eq(){return this},maybeSingle:async()=>table==='admin_user_controls'?{data:control,error:controlError}:{data:lifecycle,error:failure}};
}};
const request=new Request('http://localhost/',{headers:{authorization:'Bearer ficticio'}});
try {
 delete process.env.ACCOUNT_LIFECYCLE_ENABLED;
 assert.equal((await getAuthenticatedUser(admin,request)).ok,true);assert.deepEqual(calls,['admin_user_controls']);
 process.env.ACCOUNT_LIFECYCLE_ENABLED='true';calls=[];
 assert.equal((await getAuthenticatedUser(admin,request)).ok,true);assert.deepEqual(calls,['admin_user_controls','account_lifecycle']);
 lifecycle={status:'inactive'};let result=await getAuthenticatedUser(admin,request);assert.equal(result.status,403);assert.equal(result.code,'account_inactive');
 if(recovery)assert.equal((await getAccountRecoveryUser(admin,request)).ok,true);
 lifecycle={status:'active'};assert.equal((await getAuthenticatedUser(admin,request)).ok,true);
 lifecycle={status:'unknown'};assert.equal((await getAuthenticatedUser(admin,request)).status,503);
 lifecycle=null;failure={code:'database_down'};assert.equal((await getAuthenticatedUser(admin,request)).status,503);
 failure=null;control={status:'suspended'};calls=[];assert.equal((await getAuthenticatedUser(admin,request)).status,403);assert.deepEqual(calls,['admin_user_controls']);
 if(recovery)assert.equal((await getAccountRecoveryUser(admin,request)).status,403);
 if(recovery){control=null;controlError={code:'42P01'};assert.equal((await getAccountRecoveryUser(admin,request)).status,503)}
}finally{if(original===undefined)delete process.env.ACCOUNT_LIFECYCLE_ENABLED;else process.env.ACCOUNT_LIFECYCLE_ENABLED=original}
console.log('Control de API: desactivado por defecto y cerrado ante errores verificados.');
