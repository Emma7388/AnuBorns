// Prueba la ruta real con datos y respuestas ficticios; nunca llama a Mercado Pago.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
const seller='22222222-2222-4222-8222-222222222222',buyer='11111111-1111-4111-8111-111111111111';
const orderId='cccccccc-cccc-4ccc-8ccc-ccccccccccc4',intentId='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
let state;
function reset(){state={status:null,posts:0,network:[],actor:seller,itemSeller:seller,postResult:201,
 order:{id:orderId,user_id:buyer,status:'approved',total_amount:500,currency:'ARS',payment_id:'123456',preference_id:'pref'},
 payment:{id:123456,external_reference:orderId,status:'approved',captured:true,currency_id:'ARS',transaction_amount:500,transaction_amount_refunded:0,order:{id:99}},
 merchant:{id:99,external_reference:orderId,preference_id:'pref',total_amount:500,paid_amount:500,payments:[{id:123456,status:'approved'}]}}}
reset();
const admin={from(table){
 const q={select(){return this},eq(){return this},in(){return this},maybeSingle(){
  if(table==='orders')return Promise.resolve({data:state.order,error:null});
  if(table==='after_sales_refund_intents')return Promise.resolve({data:state.status?{id:intentId,payment_id:'123456',amount:500,currency:'ARS',status:state.status}:null,error:null});
  if(table==='seller_mercadopago_accounts')return Promise.resolve({data:{access_token:'fake-token'},error:null});
  throw Error('Tabla inesperada '+table);
 },then(ok,no){return Promise.resolve({data:table==='order_items'?[{seller_user_id:state.itemSeller,product_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}]:[],error:null}).then(ok,no)}};return q;
},async rpc(name){
 if(name==='begin_after_sales_refund'){if(state.caseOpen)return {data:null,error:{message:'after_sales_case_open'}};state.status??='prepared';return {data:{intent_id:intentId,status:state.status},error:null}}
 if(name==='claim_after_sales_refund'){if(state.status!=='prepared')return {data:false};state.status='submitted';return {data:true}}
 if(name==='flag_after_sales_refund_review'){if(state.status==='submitted')state.status='needs_review';return {data:null}}
 if(name==='reconcile_after_sales_refund'){state.status='confirmed';state.order.status='refunded';return {data:true,error:null}}
 throw Error('RPC inesperada '+name);
}};
const moduleUrl=(name)=>new URL(`../src/lib/${name}.js`,import.meta.url);
await mock.module(moduleUrl('apiResponse'),{exports:{jsonResponse:(body,status=200)=>Response.json(body,{status})}});
await mock.module(moduleUrl('serverAuth'),{exports:{getAuthenticatedUser:async()=>({ok:true,user:{id:state.actor}})}});
await mock.module(moduleUrl('serverRequest'),{exports:{readJsonBody:async(request)=>({ok:true,data:await request.json()})}});
await mock.module(moduleUrl('serverRateLimit'),{exports:{checkRateLimit:async()=>({allowed:true})}});
await mock.module(moduleUrl('supabaseServer'),{exports:{getSupabaseAdmin:()=>admin}});
await mock.module(moduleUrl('mercadopagoTokenCrypto'),{exports:{decryptMercadoPagoToken:()=> 'fake-token'}});
await mock.module(moduleUrl('paymentStatus'),{exports:{mergeMercadoPagoPaymentDetail:()=> 'mp_status_detail:refunded'}});
await mock.module(moduleUrl('paymentMovement'),{exports:{recordOrderPaymentMovement:async()=>{}}});
const {POST}=await import('../src/pages/api/after-sales-refunds.js');
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,options={})=>{state.network.push({url:String(url),method:options.method||'GET',key:options.headers?.['X-Idempotency-Key']});
 if(String(url).includes('/refunds')){state.posts++;if(state.postResult==='timeout')throw Error('timeout');return new Response(null,{status:state.postResult})}
 if(String(url).includes('/merchant_orders/'))return Response.json(state.merchant);
 if(String(url).includes('/payments/'))return Response.json(state.payment);
 throw Error('Red inesperada');};
const invoke=(extra={})=>POST({request:new Request('http://localhost/api/after-sales-refunds',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({orderId,confirmed:true,expectedAmount:500,expectedCurrency:'ARS',...extra})})});
test('una sola solicitud remota con clave persistente, aun al repetir',async()=>{reset();assert.equal((await invoke()).status,202);assert.equal((await invoke()).status,409);assert.equal(state.posts,1);assert.equal(state.network.find(v=>v.method==='POST').key,intentId)});
test('bloquea pagos múltiples sin realizar reembolso',async()=>{reset();state.merchant.payments.push({id:777,status:'approved'});assert.equal((await invoke()).status,409);assert.equal(state.posts,0)});
test('un vendedor ajeno no accede al pago ni puede reembolsarlo',async()=>{reset();state.actor=buyer;assert.equal((await invoke()).status,404);assert.equal(state.network.length,0)});
test('un importe diferente del mostrado bloquea la devolución',async()=>{reset();assert.equal((await invoke({expectedAmount:499})).status,409);assert.equal(state.network.length,0)});
test('un timeout queda en revisión y no se reenvía',async()=>{reset();state.postResult='timeout';assert.equal((await invoke()).status,502);assert.equal(state.status,'needs_review');assert.equal((await invoke()).status,409);assert.equal(state.posts,1)});
test('un reembolso confirmado se concilia sin enviar otro POST',async()=>{reset();state.postResult='timeout';await invoke();state.payment.status='refunded';state.payment.transaction_amount_refunded=500;state.merchant.payments[0].status='refunded';const response=await invoke({action:'check',confirmed:false});assert.equal(response.status,200);assert.equal((await response.json()).status,'confirmed');assert.equal(state.posts,1)});
test('un reclamo abierto impide reembolso y no contacta Mercado Pago',async()=>{reset();state.caseOpen=true;const response=await invoke();assert.equal(response.status,409);assert.match((await response.json()).error,/reclamo abierto/);assert.equal(state.network.length,0)});
test.after(()=>{globalThis.fetch=originalFetch});
