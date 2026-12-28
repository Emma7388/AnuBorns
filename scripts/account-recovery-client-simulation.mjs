// Ensaya el diálogo y sus solicitudes sin servidor ni cuentas reales.
import assert from 'node:assert/strict';
import {recoverAccountAfterLogin} from '../src/lib/accountRecovery.js';
const session={access_token:'token-ficticio'};
function dialog(answer){
 const deadline={textContent:''};let close;
 return {returnValue:'',deadline,querySelector:()=>deadline,addEventListener:(_name,fn)=>{close=fn},showModal(){queueMicrotask(()=>{this.returnValue=answer;close()})}};
}
let calls=[],out=0,state='active',status=200;
const signOut=async()=>{out++};
const fetchImpl=async(url,options)=>{
 calls.push({url,method:options.method,body:options.body});
 const payload=options.method==='GET'?{status:state,recoverUntil:new Date(Date.now()+60000).toISOString()}:{ok:true,status:'active'};
 return {ok:status===200,json:async()=>payload};
};
let result=await recoverAccountAfterLogin({enabled:false,session,signOut,fetchImpl});assert.equal(result.ok,true);assert.equal(calls.length,0);
result=await recoverAccountAfterLogin({enabled:true,session,signOut,fetchImpl});assert.equal(result.ok,true);assert.equal(calls.length,1);
calls=[];state='inactive';const accepted=dialog('confirm');
result=await recoverAccountAfterLogin({enabled:true,session,dialog:accepted,signOut,fetchImpl});
assert.equal(result.ok,true);assert.deepEqual(calls.map(call=>call.method),['GET','POST']);assert.deepEqual(JSON.parse(calls[1].body),{confirm:true});assert.match(accepted.deadline.textContent,/Podés recuperarla/);
calls=[];result=await recoverAccountAfterLogin({enabled:true,session,dialog:dialog('cancel'),signOut,fetchImpl});assert.equal(result.ok,false);assert.equal(out,1);assert.equal(calls.length,1);
state='expired';result=await recoverAccountAfterLogin({enabled:true,session,signOut,fetchImpl});assert.equal(result.ok,false);assert.equal(out,2);
state='inactive';status=500;result=await recoverAccountAfterLogin({enabled:true,session,dialog:dialog('confirm'),signOut,fetchImpl});assert.equal(result.ok,false);assert.equal(out,3);
status=200;result=await recoverAccountAfterLogin({enabled:true,session:null,signOut,fetchImpl});assert.equal(result.ok,false);assert.equal(out,4);
console.log('Diálogo de recuperación: confirmación, cancelación, vencimiento y fallos verificados.');
