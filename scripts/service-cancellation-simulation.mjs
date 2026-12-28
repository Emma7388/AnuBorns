// Ejercita la API real con autenticación y base ficticias, sin acceso a usuarios reales.
import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ad = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
let state = {authenticated:true,calls:[],dbError:null};
const lib = name => new URL(`../src/lib/${name}.js`,import.meta.url);
const admin = { async rpc(name,args) { state.calls.push({name,args}); return state.dbError ? {data:null,error:{message:state.dbError}} : {data:'case-id',error:null}; } };
await mock.module(lib('apiResponse'),{exports:{jsonResponse:(body,status=200)=>Response.json(body,{status})}});
await mock.module(lib('serverRequest'),{exports:{readJsonBody:async request=>({ok:true,data:await request.json()})}});
await mock.module(lib('serverRateLimit'),{exports:{checkRateLimit:async()=>({allowed:true})}});
await mock.module(lib('serverAuth'),{exports:{getAuthenticatedUser:async()=>state.authenticated?{ok:true,user:{id:owner}}:{ok:false,error:'No autorizado',status:401}}});
await mock.module(lib('supabaseServer'),{exports:{getSupabaseAdmin:()=>admin}});
const {POST} = await import('../src/pages/api/solicitudes-baja.js');
const send = body=>POST({request:new Request('http://localhost/api/solicitudes-baja',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
test('asocia la solicitud a la sesión y no acepta identidad desde el navegador',async()=>{
  state={authenticated:true,calls:[],dbError:null}; const result=await send({kind:'advertising',advertisementId:ad,userId:'intruso'});
  assert.equal(result.status,201); assert.equal(state.calls[0].args.p_actor,owner); assert.equal(state.calls[0].args.p_advertisement,ad);
});
test('rechaza sin sesión y valida la selección antes de consultar la base',async()=>{
  state={authenticated:false,calls:[],dbError:null}; assert.equal((await send({kind:'account'})).status,401); assert.equal(state.calls.length,0);
  state.authenticated=true; assert.equal((await send({kind:'account',advertisementId:ad})).status,400); assert.equal(state.calls.length,0);
});
test('no registra una publicidad ajena y no informa éxito',async()=>{
  state={authenticated:true,calls:[],dbError:'advertisement_not_available'}; const result=await send({kind:'advertising',advertisementId:ad}); assert.equal(result.status,404); assert.equal((await result.json()).ok,undefined);
});
