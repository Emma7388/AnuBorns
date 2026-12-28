// Ensayos de la API de creación sin llamadas a Mercado Pago ni datos reales.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
const lib = (name) => new URL(`../src/lib/${name}.js`, import.meta.url);
const ad='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', owner='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', payment='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
let state;
const admin = {
  from(table) {
    let fields=''; let isActiveQuery=false;
    const q={ select(value){fields=value;return q},eq(){return q},is(){isActiveQuery=true;return q},order(){return q},limit(){return q},async maybeSingle(){
      if(table==='advertisement_payments') return {data:null,error:null};
      if(isActiveQuery) return {data:state.retiring?null:{id:ad},error:null};
      if(fields==='id,retirement_started_at') return {data:{id:ad,retirement_started_at:state.retiring?'2026-12-27T00:00:00Z':null},error:null};
      return {data:{id:ad,brand_name:'Firma',status:'draft',archived_at:null},error:null};
    }}; return q;
  },
  async rpc(name,args){state.calls.push({name,args});if(name==='begin_advertisement_order_payment')return {data:{payment_id:payment,brand_name:'Firma'},error:null};if(name==='save_advertisement_order')return {data:{can_open:!state.retiring},error:null};throw Error('unexpected rpc')},
};
await mock.module(lib('serverAuth'),{exports:{getAuthenticatedUser:async()=>({ok:true,user:{id:owner,email:'test@example.invalid'}})}});
await mock.module(lib('serverRateLimit'),{exports:{checkRateLimit:async()=>({allowed:true})}});
await mock.module(lib('supabaseServer'),{exports:{getSupabaseAdmin:()=>admin}});
await mock.module(lib('serverRequest'),{exports:{readJsonBody:async()=>({ok:true,data:{advertisement_id:ad}})}});
await mock.module(lib('advertisementOrders'),{exports:{
  createAdvertisementOrder:async()=>{if(state.retireDuringCreate)state.retiring=true;return {state:'created',orderId:'ORD123',checkoutUrl:'https://www.mercadopago.com.ar/checkout'}},
  findAdvertisementOrder:async()=>({state:'retry'}),classifyAdvertisementOrder:()=> 'cancelable',applyAdvertisementOrder:async()=>({ok:true}),
}});
process.env.MERCADOPAGO_ACCESS_TOKEN='ficticio';process.env.SITE_URL='https://example.invalid';process.env.ADVERTISEMENT_ORDERS_ENABLED='true';
const {POST}=await import('../src/pages/api/advertisement-checkout.js');
const invoke=()=>POST({request:new Request('http://localhost/api/advertisement-checkout',{method:'POST'})});
test('reserva, guarda la orden y entrega el enlace propio',async()=>{state={calls:[],retiring:false};const response=await invoke();assert.equal(response.status,200);assert.equal((await response.json()).payment_record_id,payment);assert.deepEqual(state.calls.map(x=>x.name),['begin_advertisement_order_payment','save_advertisement_order'])});
test('un retiro durante la creación impide devolver el enlace',async()=>{state={calls:[],retiring:false,retireDuringCreate:true};const response=await invoke();assert.equal(response.status,409);assert.equal((await response.json()).init_point,undefined);assert.deepEqual(state.calls.map(x=>x.name),['begin_advertisement_order_payment','save_advertisement_order'])});
