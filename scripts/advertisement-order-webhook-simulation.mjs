// Ensayo funcional del webhook firmado, sin credenciales ni llamadas reales.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
const record='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', orderId='ORDTEST123';
process.env.MERCADOPAGO_ACCESS_TOKEN='token-ficticio';
process.env.MERCADOPAGO_WEBHOOK_SECRET='secreto-ficticio';
let state;
const admin={from(){const q={select(){return q},eq(){return q},async maybeSingle(){return {data:state.missing?null:{id:record,mp_order_id:orderId,checkout_kind:'order'},error:null}}};return q},async rpc(name,args){state.calls.push({name,args});return state.fail?{data:null,error:{message:'fallo'}}:{data:{ok:true,status:'approved'},error:null}}};
await mock.module(new URL('../src/lib/supabaseServer.js',import.meta.url),{exports:{getSupabaseAdmin:()=>admin}});
const {POST}=await import('../src/pages/api/mercadopago-webhook.js');
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url)=>{state.urls.push(String(url));return new Response(JSON.stringify({id:orderId,external_reference:`advertisement_${record}`,total_amount:'5000.00',currency:'ARS',status:'processed',status_detail:'accredited'}),{status:200})};
function request(valid=true,extra=''){
  const ts=String(Date.now()), requestId='solicitud-ficticia';
  const signature=createHmac('sha256','secreto-ficticio').update(`id:${orderId.toLowerCase()};request-id:${requestId};ts:${ts};`).digest('hex');
  return new Request(`https://test.invalid/api/mercadopago-webhook?data.id=${orderId}${extra}`,{method:'POST',headers:{'content-type':'application/json','x-request-id':requestId,'x-signature':`ts=${ts},v1=${valid?signature:'0'.repeat(64)}`},body:JSON.stringify({type:'order',data:{id:orderId}})});
}
test('notificación firmada consulta la orden vinculada y acredita',async()=>{state={urls:[],calls:[]};assert.equal((await POST({request:request()})).status,200);assert.equal(state.calls[0].name,'apply_advertisement_order');assert.equal(state.calls[0].args.p_state,'approved')});
test('el identificador consultado es el firmado aunque exista otro parámetro',async()=>{state={urls:[],calls:[]};assert.equal((await POST({request:request(true,'&id=ORDOTHER')})).status,200);assert.ok(state.urls[0].endsWith('/ORDTEST123'))});
test('firma inválida no consulta al proveedor',async()=>{state={urls:[],calls:[]};assert.equal((await POST({request:request(false)})).status,401);assert.equal(state.urls.length,0)});
test('si aún no está vinculada pide reintento de webhook',async()=>{state={urls:[],calls:[],missing:true};assert.equal((await POST({request:request()})).status,503);assert.equal(state.calls.length,0)});
process.on('exit',()=>{globalThis.fetch=originalFetch});
