// Simula autenticación y Supabase: no modifica publicidades reales ni llama a MP.
import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
const owner='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',ad='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let state={authenticated:true,calls:[],error:null,missingColumn:false};
const lib=name=>new URL(`../src/lib/${name}.js`,import.meta.url);
const admin={
  async rpc(name,args){state.calls.push({name,args});return state.error?{data:null,error:{message:state.error}}:{data:{id:ad,archived_at:'2026-12-01'},error:null}},
  from(){let fields='';const q={select(v){fields=v;return q},eq(){return q},order(){return q},async limit(){return state.missingColumn&&fields.includes('archived_at')?{data:null,error:{code:'42703',message:'column archived_at does not exist'}}:{data:[],error:null}}};return q},
};
await mock.module(lib('serverAuth'),{exports:{getAuthenticatedUser:async()=>state.authenticated?{ok:true,user:{id:owner}}:{ok:false,error:'No autorizado',status:401}}});
await mock.module(lib('serverRateLimit'),{exports:{checkRateLimit:async()=>({allowed:true})}});
await mock.module(lib('supabaseServer'),{exports:{getSupabaseAdmin:()=>admin}});
const item=await import('../src/pages/api/advertisements/[id].js');
const collection=await import('../src/pages/api/advertisements.js');
const invoke=id=>item.DELETE({request:new Request('http://localhost/api/advertisements/x',{method:'DELETE'}),params:{id}});
test('solo usa el usuario autenticado y archiva en la RPC',async()=>{state={authenticated:true,calls:[],error:null};const r=await invoke(ad);assert.equal(r.status,200);assert.deepEqual(state.calls[0],{name:'archive_advertisement',args:{p_ad_id:ad,p_user_id:owner}})});
test('rechaza sesión ausente y publicidad ajena',async()=>{state={authenticated:false,calls:[],error:null};assert.equal((await invoke(ad)).status,401);assert.equal(state.calls.length,0);state={authenticated:true,calls:[],error:'advertisement_not_found'};assert.equal((await invoke(ad)).status,404)});
test('sin migración conserva el listado y deshabilita la función de retiro',async()=>{state={authenticated:true,calls:[],error:null,missingColumn:true};const r=await collection.GET({request:new Request('http://localhost/api/advertisements')});const body=await r.json();assert.equal(r.status,200);assert.equal(body.archiveAvailable,false);assert.deepEqual(body.advertisements,[])});
