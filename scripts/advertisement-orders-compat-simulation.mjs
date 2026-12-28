// Verifica el despliegue gradual sin migración; no usa servicios reales.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
const lib=(name)=>new URL(`../src/lib/${name}.js`,import.meta.url);
const ad='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', owner='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', payment='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
let calls=[];
const admin={from(table){let fields='';let active=false;const q={select(value){fields=value;return q},eq(){return q},is(){active=true;return q},order(){return q},limit(){return q},async maybeSingle(){
  if(table==='advertisements'&&fields==='id,retirement_started_at')return {data:null,error:{code:'42703',message:'column retirement_started_at does not exist'}};
  if(table==='advertisements'&&active)return {data:{id:ad},error:null};
  if(table==='advertisements')return {data:{id:ad,brand_name:'Firma',status:'awaiting_payment',archived_at:null},error:null};
  if(fields.includes('checkout_kind'))return {data:null,error:{code:'42703',message:'column checkout_kind does not exist'}};
  return {data:{id:payment,init_point:'https://www.mercadopago.com.ar/checkout',payment_id:null},error:null};
}};return q},async rpc(name){calls.push(name);throw Error('unexpected rpc')}};
await mock.module(lib('serverAuth'),{exports:{getAuthenticatedUser:async()=>({ok:true,user:{id:owner,email:'test@example.invalid'}})}});
await mock.module(lib('serverRateLimit'),{exports:{checkRateLimit:async()=>({allowed:true})}});
await mock.module(lib('supabaseServer'),{exports:{getSupabaseAdmin:()=>admin}});
await mock.module(lib('serverRequest'),{exports:{readJsonBody:async()=>({ok:true,data:{advertisement_id:ad}})}});
process.env.MERCADOPAGO_ACCESS_TOKEN='ficticio';process.env.SITE_URL='https://example.invalid';
const originalFetch=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({results:[],paging:{total:0}}),{status:200});
const {POST}=await import('../src/pages/api/advertisement-checkout.js');
const invoke=()=>POST({request:new Request('http://localhost/api/advertisement-checkout',{method:'POST'})});
test('sin migración y con Orders desactivado mantiene la preferencia anterior',async()=>{calls=[];process.env.ADVERTISEMENT_ORDERS_ENABLED='false';const response=await invoke();assert.equal(response.status,200);assert.equal((await response.json()).reused,true);assert.equal(calls.length,0)});
test('activar Orders sin migración no crea pagos',async()=>{calls=[];process.env.ADVERTISEMENT_ORDERS_ENABLED='true';const response=await invoke();assert.equal(response.status,503);assert.equal(calls.length,0)});
process.on('exit',()=>{globalThis.fetch=originalFetch});
