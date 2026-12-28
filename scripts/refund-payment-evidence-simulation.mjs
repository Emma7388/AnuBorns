// Prueba ambas rutas y la firma con información ficticia, sin llamadas externas.
import { readFile } from 'node:fs/promises';
import { createHmac,timingSafeEqual } from 'node:crypto';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRefundPaymentEvidence,safePaymentId } from '../src/lib/afterSalesRefundValidation.js';
import { verifyRefundMerchantOrder } from '../src/lib/refundEvidence.js';
const url = name => new URL(`../src/pages/api/${name}`,import.meta.url);
const secret='secreto-de-prueba', requestId='prueba';
const make=()=>({order:{id:'order-1',user_id:'buyer',status:'approved',total_amount:500,currency:'ARS',payment_id:'123456',preference_id:'pref'},payment:{id:123456,status:'refunded',external_reference:'order-1',transaction_amount:500,transaction_amount_refunded:500,currency_id:'ARS',order:{id:99}},merchant:{id:99,external_reference:'order-1',preference_id:'pref',total_amount:500,payments:[{id:123456,status:'refunded'}]},urls:[],updates:[]});
let state=make();
const admin={from(table){
  const q={select(){return this},eq(){return this},in(){return this},update(data){state.updates.push(data);return this},maybeSingle(){return Promise.resolve({data:table==='orders'?state.order:null,error:null})},then(ok,bad){return Promise.resolve({data:[],error:null}).then(ok,bad)}};return q;
}};
const fetch=async (url)=>{state.urls.push(String(url));return Response.json(String(url).includes('/merchant_orders/')?state.merchant:state.payment)};
const context=vm.createContext({URL,Request,Response,AbortSignal,Buffer,Date,console,fetch,process:{env:{MERCADOPAGO_ACCESS_TOKEN:'ficticio',MERCADOPAGO_WEBHOOK_SECRET:secret}}});
const stubs={
  crypto:{createHmac,timingSafeEqual},
  '../../lib/supabaseServer.js':{getSupabaseAdmin:()=>admin},
  '../../lib/saleDispatches.js':{createInitialSaleDispatches:async()=>({ok:true})},
  '../../lib/paymentStatus.js':{getInternalPaymentStatusFromMercadoPago:p=>p.status,mergeMercadoPagoPaymentDetail:()=>''},
  '../../lib/atomicOrders.js':{isProductReservationConflictError:()=>false},
  '../../lib/afterSalesRefundValidation.js':{safePaymentId,validateRefundPaymentEvidence},
  '../../lib/refundEvidence.js':{verifyRefundMerchantOrder},
  '../../lib/paymentMovement.js':{recordOrderPaymentMovement:async()=>{}},
  '../../lib/serverRequest.js':{readJsonBody:async request=>({ok:true,data:await request.json()})},
  '../../lib/publicationPayments.js':{applyPublicationPayment:async()=>({handled:false})},
  '../../lib/advertisementPayments.js':{applyAdvertisementPayment:async()=>({handled:false})},
  '../../lib/advertisementOrders.js':{applyAdvertisementOrder:async()=>({handled:false})},
  '../../lib/mercadopagoTokenCrypto.js':{decryptMercadoPagoToken:()=>''},
  '../../lib/apiResponse.js':{jsonResponse:(body,status=200)=>Response.json(body,{status})},
  '../../lib/orderInput.js':{getUniqueStringIds:()=>[]},
  '../../lib/serverAuth.js':{getAuthenticatedUser:async()=>({ok:true,user:{id:'buyer'}})},
  '../../lib/serverRateLimit.js':{checkRateLimit:async()=>({allowed:true})},
};
async function module(name){
  const m=new vm.SourceTextModule(await readFile(url(name),'utf8'),{context});
  await m.link(specifier=>{if(!stubs[specifier])throw Error(`Dependencia sin simulación: ${specifier}`);return new vm.SyntheticModule(Object.keys(stubs[specifier]),function(){for(const [key,value] of Object.entries(stubs[specifier]))this.setExport(key,value)},{context})});
  await m.evaluate();return m.namespace;
}
const webhook=await module('mercadopago-webhook.js'), sync=await module('mercadopago-payment-sync.js');
function notify(extra=''){
  const ts=String(Date.now()),id='123456';
  const sig=createHmac('sha256',secret).update(`id:${id};request-id:${requestId};ts:${ts};`).digest('hex');
  return new Request(`https://test.invalid/?data.id=${id}${extra}`,{method:'POST',headers:{'x-signature':`ts=${ts},v1=${sig}`,'x-request-id':requestId,'content-type':'application/json'},body:JSON.stringify({type:'payment',data:{id}})});
}
function syncRequest(paymentId='123456'){return new Request('https://test.invalid/',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({orderId:'order-1',paymentId})})}
test('webhook consulta el identificador firmado aunque exista otro id',async()=>{state=make();const response=await webhook.POST({request:notify('&id=999999')});assert.equal(response.status,200);assert.match(state.urls[0],/\/123456$/);assert.equal(state.updates.length,1)});
test('webhook rechaza respuesta con id diferente del firmado',async()=>{state=make();state.payment.id=999999;assert.equal((await webhook.POST({request:notify()})).status,502);assert.equal(state.updates.length,0)});
test('webhook no confirma importes incompletos ni otro pago',async()=>{for(const mutate of [s=>s.payment.transaction_amount_refunded=499,s=>delete s.payment.transaction_amount_refunded,s=>s.order.payment_id='999999']){state=make();mutate(state);assert.equal((await webhook.POST({request:notify()})).status,503);assert.equal(state.updates.length,0)}});
test('sincronización rechaza devolución incompleta y acepta una coincidente',async()=>{state=make();state.payment.transaction_amount_refunded=499;assert.equal((await sync.POST({request:syncRequest()})).status,409);assert.equal(state.updates.length,0);state=make();assert.equal((await sync.POST({request:syncRequest()})).status,200);assert.equal(state.updates.length,1)});
test('sincronización valida identificador y referencia antes de modificar la orden',async()=>{
  state=make();assert.equal((await sync.POST({request:syncRequest('../otra-ruta')})).status,400);assert.equal(state.urls.length,0);
  state=make();state.payment.id=999999;assert.equal((await sync.POST({request:syncRequest()})).status,502);assert.equal(state.updates.length,0);
  state=make();state.payment.external_reference='';assert.equal((await sync.POST({request:syncRequest()})).status,409);assert.equal(state.updates.length,0);
});
test('ambas rutas rechazan pagos adicionales o una orden comercial ajena',async()=>{
  state=make();state.merchant.payments.push({id:222,status:'approved'});assert.equal((await webhook.POST({request:notify()})).status,503);assert.equal(state.updates.length,0);
  state=make();state.merchant.id=100;assert.equal((await sync.POST({request:syncRequest()})).status,409);assert.equal(state.updates.length,0);
});
test('no confirma sin orden comercial o si Mercado Pago falla',async()=>{
  state=make();delete state.payment.order;assert.equal((await webhook.POST({request:notify()})).status,503);assert.equal(state.updates.length,0);
  state=make();assert.equal(await verifyRefundMerchantOrder({order:state.order,payment:state.payment,tokens:['ficticio'],fetchImpl:async()=>{throw Error('offline')}}),false);
});
test('validación rechaza identificación, moneda, referencia y montos inválidos',()=>{for(const mutate of [s=>s.payment.id=999999,s=>s.payment.currency_id='USD',s=>s.payment.external_reference='',s=>s.payment.transaction_amount_refunded=499,s=>delete s.payment.transaction_amount_refunded]){const s=make();mutate(s);assert.equal(validateRefundPaymentEvidence(s),false)}assert.equal(validateRefundPaymentEvidence(make()),true)});
