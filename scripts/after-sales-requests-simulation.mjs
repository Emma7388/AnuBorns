// Ensaya la API real de solicitudes con dependencias ficticias y sin red.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
const buyer='11111111-1111-4111-8111-111111111111',order='cccccccc-cccc-4ccc-8ccc-ccccccccccc4';
let state={authenticated:true,rpc:[]};
const admin={async rpc(name,params){state.rpc.push({name,params});return {data:'case-id',error:null}}};
const mod=(name)=>new URL(`../src/lib/${name}.js`,import.meta.url);
await mock.module(mod('apiResponse'),{exports:{jsonResponse:(body,status=200)=>Response.json(body,{status})}});
await mock.module(mod('serverAuth'),{exports:{getAuthenticatedUser:async()=>state.authenticated?{ok:true,user:{id:buyer}}:{ok:false,error:'No autorizado',status:401}}});
await mock.module(mod('serverRequest'),{exports:{readJsonBody:async(request)=>({ok:true,data:await request.json()})}});
await mock.module(mod('serverRateLimit'),{exports:{checkRateLimit:async()=>({allowed:true})}});
await mock.module(mod('supabaseServer'),{exports:{getSupabaseAdmin:()=>admin}});
const {POST}=await import('../src/pages/api/after-sales.js');
const invoke=(patch={})=>POST({request:new Request('http://localhost/api/after-sales',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({orderId:order,itemId:'1',type:'exchange',quantity:1,reason:'Cambio por talle',...patch})})});
test('asocia el usuario autenticado e ignora identidad y dinero enviados desde el navegador',async()=>{state={authenticated:true,rpc:[]};const r=await invoke({sellerId:'atacante',amount:1});assert.equal(r.status,201);assert.equal(state.rpc.length,1);assert.equal(state.rpc[0].params.p_actor,buyer);assert.equal('p_amount' in state.rpc[0].params,false)});
test('rechaza solicitudes sin sesión o sin motivo sin llamar a la base',async()=>{state={authenticated:false,rpc:[]};assert.equal((await invoke()).status,401);assert.equal(state.rpc.length,0);state={authenticated:true,rpc:[]};assert.equal((await invoke({reason:'no'})).status,400);assert.equal(state.rpc.length,0)});
