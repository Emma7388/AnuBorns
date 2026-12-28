// Simula carrito, destacados y checkout sin red ni datos reales.
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const dir=new URL('../',import.meta.url);
const paths={cart:'src/lib/cart.js',featured:'src/lib/featuredProducts.js','checkout-ui':'src/scripts/checkout.js','cart-ui':'src/scripts/cart.js'};
const load=async(name,context,mocks)=>{const mod=new vm.SourceTextModule(await readFile(new URL(paths[name],dir),'utf8'),{context});await mod.link(spec=>new vm.SyntheticModule(Object.keys(mocks[spec]),function(){for(const [key,value] of Object.entries(mocks[spec]))this.setExport(key,value)},{context}));await mod.evaluate();return mod.namespace;};
const product={id:'p1',user_id:'seller',title:'Ficticio',price:100,currency:'ARS',location:'TODAS',locations:['CAMPANA','ZARATE','LIMA'],shipping_rates:{CAMPANA:700,ZARATE:800,LIMA:900},delivery_methods:['envio'],stock:2,publication_type:'permanent',publication_status:'active'};
let selection='';
const cartSupabase={auth:{getSession:async()=>({data:{session:null}})},from:()=>({select(fields){selection=fields;return this},in:async()=>({data:[Object.fromEntries(selection.split(',').map(k=>[k.trim(),product[k.trim()]]))]})})};
const cartContext=vm.createContext({console,Date,Map,Set,Number,String,Array,Boolean,Math,fetch:async()=>({ok:true,json:async()=>({sold_product_ids:[]})})});
const cart=await load('cart',cartContext,{'./supabaseClient':{supabase:cartSupabase},'./browserStorage.js':{readStorageJson:()=>[{product_id:'p1',quantity:1,price_snapshot:100}],removeStorageValue:()=>{},writeStorageJson:()=>{}}});
const items=await cart.getCart();assert.deepEqual(JSON.parse(JSON.stringify(items[0].product.shipping_rates)),product.shipping_rates);assert.deepEqual(Array.from(items[0].product.locations),product.locations);

let selected='';
const featureAdmin={from(table){return {select(fields){selected=fields;return this},in(){return this},order(){return this},limit(){return this},abortSignal:async()=>({data:table==='order_items'?[]:[Object.fromEntries(selected.split(',').map(k=>[k.trim(),product[k.trim()]]))],error:null})}}};
const featuredContext=vm.createContext({console,Date,Map,Set,Number,String,Array,Boolean,Math,setTimeout,clearTimeout,AbortController});
const featured=await load('featured',featuredContext,{'./supabaseServer.js':{getSupabaseAdmin:()=>featureAdmin},'./soldProducts.js':{filterAvailableProducts:async(_admin,rows)=>rows}});
const featuredResult=await featured.getFeaturedProducts();assert.equal(featuredResult.error,'');assert.equal(featuredResult.items[0].shippingRates.CAMPANA,700);assert.equal(featuredResult.items[0].locations.length,3);

class Element{constructor(){this.dataset={};this.style={};this.handlers={};this.textContent='';this.value='';this.innerHTML='';this.children=[];this.classes=new Set(['ab-is-hidden']);this.classList={add:x=>this.classes.add(x),remove:x=>this.classes.delete(x),contains:x=>this.classes.has(x),toggle:(x,on)=>on?this.classes.add(x):this.classes.delete(x)};}addEventListener(n,f){this.handlers[n]=f}appendChild(x){this.children.push(x)}setAttribute(){}contains(){return false}focus(){}requestSubmit(){this.lastSubmit=this.handlers.submit({preventDefault(){}})}}
const ids=Object.fromEntries(['checkout-empty','checkout-summary','checkout-items','checkout-subtotal','checkout-shipping-total','checkout-total','checkout-form','checkout-feedback','checkout-confirm-modal','full-name','email','phone','notes'].map(x=>[x,new Element()]));
const buttons={'[data-checkout-modal-close]':new Element(),'[data-checkout-modal-cancel]':new Element(),'[data-checkout-modal-confirm]':new Element(),'.ab-checkout-shipping-total':new Element()};
const win={location:{search:'',pathname:'/finalizar-compra',href:''},handlers:{},addEventListener(n,f){this.handlers[n]=f}};
let rate=null,removed=0;
const checkoutContext=vm.createContext({console,Date,Map,Set,Number,String,Array,Boolean,Math,URLSearchParams,HTMLElement:Element,window:win,document:{activeElement:null,getElementById:id=>ids[id]??null,querySelector:s=>buttons[s]??null,querySelectorAll:()=>[],createElement:()=>new Element(),addEventListener(){}},fetch:async()=>({ok:false,status:409,json:async()=>({error:'Cuenta no disponible',sold_product_ids:[]})})});
const checkoutMocks={'../lib/supabaseClient':{supabase:{auth:{getSession:async()=>({data:{session:{access_token:'fake',user:{id:'buyer',email:'fake@example.invalid'}}}}),getUser:async()=>({data:{user:{id:'buyer'}}})}}},'../lib/cart':{getCart:async()=>[{product_id:'p1',price_snapshot:100,quantity:1,product}],removeFromCart:async()=>{removed++}},'../lib/userProfile':{fetchUserProfile:async()=>({address:'Calle',city:'Campana'})},'../lib/productLocation':{getShippingRateForLocation:()=>rate},'../lib/shippingPreference':{clearShippingPreference(){},getProviderShippingPreference:()=>({requested:true,address:'Calle',city:'Campana'}),itemRequiresShipping:()=>true,itemSupportsShipping:()=>true}};
await load('checkout-ui',checkoutContext,checkoutMocks);await new Promise(resolve=>setTimeout(resolve,30));
assert.equal(ids['checkout-total'].textContent,'A confirmar');
await ids['checkout-form'].handlers.submit({preventDefault(){}});assert.ok(ids['checkout-feedback'].textContent.includes('no tiene una tarifa disponible o no cubre tu ciudad'));assert.equal(ids['checkout-confirm-modal'].classes.has('ab-is-hidden'),true);
rate=0;await win.handlers['ab-shipping-preference-updated']();assert.equal(ids['checkout-total'].textContent,'$100');
await ids['checkout-form'].handlers.submit({preventDefault(){}});assert.equal(ids['checkout-confirm-modal'].classes.has('ab-is-hidden'),false);
buttons['[data-checkout-modal-confirm]'].handlers.click();await ids['checkout-form'].lastSubmit;
assert.equal(ids['checkout-feedback'].textContent,'Cuenta no disponible');assert.equal(removed,0);
// La tarjeta del carrito tampoco presenta una tarifa ausente como cero.
const cartUi=await readFile(new URL(paths['cart-ui'],dir),'utf8');
const renderStart=cartUi.indexOf('const renderCart = async () => {'),renderEnd=cartUi.indexOf('\n};\n\nconst initCartPage',renderStart);
assert.ok(renderStart>=0&&renderEnd>renderStart);
class CartElement extends Element{constructor(){super();this.isConnected=true;this.childWrap=new Element()}querySelector(){return this.childWrap}replaceChildren(){this.children=[]}closest(){return null}}
const wrap=new CartElement(),empty=new CartElement(),total=new CartElement(),checkoutButton=new CartElement(),feedback=new CartElement();
let cartRate=null;
const cartUiContext=vm.createContext({console,Date,Math,Number,String,Array,Boolean,Set,Map,HTMLButtonElement:CartElement,document:{createElement:()=>new CartElement()},cartRenderVersion:0,getCartDom:()=>({itemsWrap:wrap,emptyState:empty,totalLabel:total,checkoutButton,feedback}),getCart:async()=>[{product_id:'p1',price_snapshot:100,quantity:1,product}],preloadShippingFromProfile:async()=>{},isCurrentCartRender:()=>true,groupItemsByProvider:items=>[{key:'id:seller',provider:'Vendedor',items,subtotal:100}],clearUnavailableProviderShippingPreferences(){},escapeHtml:String,itemSupportsShipping:()=>true,itemRequiresShipping:()=>true,getDisplayShippingPreference:()=>({requested:true,city:'CAMPANA'}),profileShippingAddress:'Calle',profileShippingCity:'CAMPANA',getGroupShippingCost:()=>cartRate,formatPrice:n=>String(n),isProviderCheckoutKey:()=>true,getProviderCheckoutHref:()=>'/finalizar-compra',getPublicProductHref:()=>'/producto/p1'});
const render=vm.runInContext(`${cartUi.slice(renderStart,renderEnd+3)}\nrenderCart;`,cartUiContext);
await render();assert.equal(total.textContent,'A confirmar');assert.ok(wrap.children.at(-1).innerHTML.includes('A confirmar'));
cartRate=0;await render();assert.equal(total.textContent,'$100');
cartRate=700;await render();assert.equal(total.textContent,'$800');
console.log('Carrito, destacados y checkout: tarifas, totales y conflictos verificados.');
