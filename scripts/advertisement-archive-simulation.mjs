// Simula autenticación y Supabase: no modifica publicidades reales ni llama a MP.
import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
const owner='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',ad='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let state={authenticated:true,calls:[],error:null,missingColumn:false};
process.env.ADVERTISEMENT_ORDERS_ENABLED='true';
const lib=name=>new URL(`../src/lib/${name}.js`,import.meta.url);
const admin={
  async rpc(name,args){state.calls.push({name,args});if(state.error)return {data:null,error:{message:state.error}};if(name==='begin_advertisement_retirement')return {data:state.retirement??{payment_id:null},error:null};if(['finish_unpaid_advertisement_retirement','finish_canceled_advertisement_order'].includes(name))return {data:{id:ad,closed:true},error:null};return {data:{id:ad,archived_at:'2026-12-01'},error:null}},
  from(){let fields='';const q={select(v){fields=v;return q},eq(){return q},order(){return q},limit(){return q},then(resolve){return resolve(state.missingColumn&&fields.includes('archived_at')?{data:null,error:{code:'42703',message:'column archived_at does not exist'}}:{data:[],error:null})},async maybeSingle(){return {data:state.payment??{id:'p',checkout_kind:'preference'},error:null}}};return q},
};
await mock.module(lib('serverAuth'),{exports:{getAuthenticatedUser:async()=>state.authenticated?{ok:true,user:{id:owner}}:{ok:false,error:'No autorizado',status:401}}});
await mock.module(lib('serverRateLimit'),{exports:{checkRateLimit:async()=>({allowed:true})}});
await mock.module(lib('supabaseServer'),{exports:{getSupabaseAdmin:()=>admin}});
await mock.module(lib('advertisementPreferenceClosure'),{exports:{verifyClosedAdvertisementPreference:async()=>state.outcome??{state:'retry'}}});
await mock.module(lib('advertisementPayments'),{exports:{ADVERTISEMENT_REFERENCE_PREFIX:'advertisement:',applyAdvertisementPayment:async()=>({ok:true})}});
await mock.module(lib('advertisementOrders'),{exports:{findAdvertisementOrder:async()=>({state:'retry'}),cancelAdvertisementOrder:async()=>state.orderOutcome??{state:'retry'},applyAdvertisementOrder:async()=>({ok:true})}});
const item=await import('../src/pages/api/advertisements/[id].js');
const collection=await import('../src/pages/api/advertisements.js');
const invoke=id=>item.DELETE({request:new Request('http://localhost/api/advertisements/x',{method:'DELETE'}),params:{id}});
test('solo usa el usuario autenticado y archiva en la RPC',async()=>{state={authenticated:true,calls:[],error:null};const r=await invoke(ad);assert.equal(r.status,200);assert.deepEqual(state.calls[0],{name:'begin_advertisement_retirement',args:{p_ad_id:ad,p_user_id:owner}});assert.equal(state.calls[1].name,'archive_advertisement')});
test('rechaza sesión ausente y publicidad ajena',async()=>{state={authenticated:false,calls:[],error:null};assert.equal((await invoke(ad)).status,401);assert.equal(state.calls.length,0);state={authenticated:true,calls:[],error:'advertisement_not_found'};assert.equal((await invoke(ad)).status,404)});
test('sin migración conserva el listado y deshabilita la función de retiro',async()=>{state={authenticated:true,calls:[],error:null,missingColumn:true};const r=await collection.GET({request:new Request('http://localhost/api/advertisements')});const body=await r.json();assert.equal(r.status,200);assert.equal(body.archiveAvailable,false);assert.deepEqual(body.advertisements,[])});
test('cierra solo tras confirmar la preferencia y ausencia de pago',async()=>{process.env.MERCADOPAGO_ACCESS_TOKEN='dummy';state={authenticated:true,calls:[],retirement:{payment_id:'p',preference_id:'pref'},outcome:{state:'closed',payments:[]}};assert.equal((await invoke(ad)).status,200);assert.equal(state.calls[1].name,'finish_unpaid_advertisement_retirement')});
test('si Mercado Pago no confirma, conserva el intento para reintentar',async()=>{process.env.MERCADOPAGO_ACCESS_TOKEN='dummy';state={authenticated:true,calls:[],retirement:{payment_id:'p',preference_id:'pref'},outcome:{state:'retry'}};assert.equal((await invoke(ad)).status,503);assert.equal(state.calls.length,1)});
test('no cierra un intento si aparece una aprobación',async()=>{process.env.MERCADOPAGO_ACCESS_TOKEN='dummy';state={authenticated:true,calls:[],retirement:{payment_id:'p',preference_id:'pref'},outcome:{state:'payment_found',payments:[]}};assert.equal((await invoke(ad)).status,409);assert.equal(state.calls.length,1)});
test('retira una orden solo tras cancelación confirmada',async()=>{process.env.MERCADOPAGO_ACCESS_TOKEN='dummy';state={authenticated:true,calls:[],retirement:{payment_id:'p'},payment:{id:'p',checkout_kind:'order',mp_order_id:'ORD1'},orderOutcome:{state:'canceled',order:{}}};assert.equal((await invoke(ad)).status,200);assert.equal(state.calls[1].name,'finish_canceled_advertisement_order')});
test('una orden acreditada no se descarta como no pagada',async()=>{process.env.MERCADOPAGO_ACCESS_TOKEN='dummy';state={authenticated:true,calls:[],retirement:{payment_id:'p'},payment:{id:'p',checkout_kind:'order',mp_order_id:'ORD1'},orderOutcome:{state:'approved',order:{}}};assert.equal((await invoke(ad)).status,409);assert.equal(state.calls.length,1)});
test('con Orders deshabilitado se conserva el retiro anterior',async()=>{process.env.ADVERTISEMENT_ORDERS_ENABLED='false';state={authenticated:true,calls:[]};assert.equal((await invoke(ad)).status,200);assert.equal(state.calls[0].name,'archive_advertisement');process.env.ADVERTISEMENT_ORDERS_ENABLED='true'});
test('un rollback no archiva una orden pendiente sin verificar',async()=>{process.env.ADVERTISEMENT_ORDERS_ENABLED='false';state={authenticated:true,calls:[],payment:{id:'p',checkout_kind:'order'}};assert.equal((await invoke(ad)).status,503);assert.equal(state.calls.length,0);process.env.ADVERTISEMENT_ORDERS_ENABLED='true'});
