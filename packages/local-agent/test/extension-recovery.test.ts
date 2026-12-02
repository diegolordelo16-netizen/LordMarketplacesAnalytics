import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const src=readFileSync(new URL('../../extension/service-worker.js',import.meta.url),'utf8');
function cut(a:string,b:string){const start=src.indexOf(a),end=src.indexOf(b,start);if(start<0||end<0)throw Error('production helper missing');return src.slice(start,end);}
function load(){
 const store:Record<string,unknown>={};
 const chrome={storage:{local:{get:async(k:string|string[])=>Object.fromEntries((Array.isArray(k)?k:[k]).map(v=>[v,store[v]])),set:async(o:Record<string,unknown>)=>Object.assign(store,o)}}};
 const h={chrome,URL,store,api:{} as Record<string,(...a:any[])=>any>};
 runInNewContext(cut("const QUEUE_KEY =","let seq =")+cut("const SELLER_PORTALS=","function detectedSellerIdentity")+cut("const SUPPORTED_HOSTS =","/** fetch com prazo")+cut("let queueWork =","function captureAccepted")+"Object.assign(api,{sellerPageType,discoveryFailure,captureDiagnostic,canContinueAfterCapture,enqueue,acknowledgeCapture,recordDiagnostic,diagnosticSummary});",h);
 return h;
}
describe('4.0.7 extension recovery',()=>{
 it('distinguishes buyer and seller pages and never infers identity from storefront',()=>{
  const {api}=load();
  expect(api.sellerPageType!('https://mercadolivre.com.br/e/negocios','mercado_livre')).toBe('BUYER_OR_PUBLIC');
  expect(api.sellerPageType!('https://vendedores.mercadolivre.com.br/resumo#menu-user','mercado_livre')).toBe('SELLER_PORTAL');
  expect(api.discoveryFailure!('mercado_livre',[],1,{}).status).toBe('SELLER_PORTAL_REQUIRED');
 });
 it('continues only after empty data, never after lost identity, challenge or queued writes',()=>{
  const {api}=load();
  expect(api.canContinueAfterCapture!({ok:false,error:'nenhum dado visível para capturar nesta página'})).toBe(true);
  expect(api.canContinueAfterCapture!({ok:false,error:'identidade da conta não identificada'})).toBe(false);
  expect(api.canContinueAfterCapture!({ok:false,queued:true,error:'nenhum dado visível para capturar nesta página'})).toBe(false);
  expect(api.captureDiagnostic!({ok:false,queued:true})).toBe('CAPTURE_QUEUED');
 });
 it('keeps queued writes distinct by account and method until acknowledged',async()=>{
  const {api,store}=load();
  const item={method:'capture.ingest',payload:{captureKey:'a',accountId:'x'}},other={...item,payload:{captureKey:'a',accountId:'y'}};
  await api.enqueue!([item]);await api.enqueue!([item,other]);expect(store['mi.queue']).toEqual([item,other]);
  await api.acknowledgeCapture!(item);expect(store['mi.queue']).toEqual([other]);
 });
 it('reports bounded diagnostic codes without arbitrary payload',async()=>{
  const {api}=load();
  await api.recordDiagnostic!('CAPTURE_OK',{marketplace:'mercado_livre',token:'private',url:'private'});
  await api.recordDiagnostic!('private');
  const result=await api.diagnosticSummary!();
  expect(result.counts).toEqual({CAPTURE_OK:1});
  expect(JSON.stringify(result)).not.toContain('private');
 });
});

describe('authenticated heartbeat acknowledgment and recovery',()=>{
 function fixture(statuses:number[],initialToken:string|null='stale-session'){
  let token=initialToken,refreshes=0;
  const requests:Array<{token:string;body:unknown}>=[],events:string[]=[];
  const h={api:{} as Record<string,(...a:any[])=>any>,console:{warn:()=>{}},Date,chrome:{runtime:{getManifest:()=>({version:'4.2.2'})}},
   discoverPort:async()=>47811,sessionToken:async()=>token,syncSession:async(_port:number,force:boolean)=>{if(force){refreshes++;token='fresh-session';}},
   diagnoseLight:async()=>({version:'4.2.2',http:{ok:true,port:47811},nativeHost:{ok:false},token:!!token,mode:'light'}),
   diagnosticSummary:async()=>({counts:{CAPTURE_OK:1},queueDepth:0}),learnPort:async()=>{},recordDiagnostic:async(code:string)=>{events.push(code);},
   fetchWithTimeout:async(_url:string,opts:any)=>{
    requests.push({token:opts.headers.authorization,body:JSON.parse(opts.body)});
    const status=statuses.shift()??200;
    return {status,ok:status===200,json:async()=>status===200?{ok:true,result:{ok:true,receivedAt:'2026-12-02T19:00:00.000Z'}}:{}};
   }};
  runInNewContext(cut('let heartbeatWork=null;','chrome.runtime.onStartup.addListener')+'Object.assign(api,{pingPrestart,status:()=>heartbeatStatus});',h);
  return {api:h.api,requests,events,refreshes:()=>refreshes};
 }
 it('recovers stale token once, confirms the server acknowledgment and emits sparse counters',async()=>{
  const f=fixture([401,200]);expect(await f.api.pingPrestart!()).toBe(true);
  expect(f.refreshes()).toBe(1);expect(f.requests.map(r=>r.token)).toEqual(['Bearer stale-session','Bearer fresh-session']);
  expect(f.requests[1]!.body).toMatchObject({diagnosis:{stability:{counts:{CAPTURE_OK:1},queueDepth:0}}});
  expect(f.api.status!()).toMatchObject({ok:true,code:'CONNECTED',port:47811});expect(f.events).toEqual(['CONNECTED']);
 });
 it('does not retry rejected origins or report green after a rejected diagnostic',async()=>{
  for(const [status,code] of [[403,'ORIGIN_REJECTED'],[500,'HEARTBEAT_REJECTED']] as const){
   const f=fixture([status]);expect(await f.api.pingPrestart!()).toBe(false);
   expect(f.refreshes()).toBe(0);expect(f.requests).toHaveLength(1);expect(f.api.status!()).toMatchObject({ok:false,code});
  }
 });
 it('bounds retries and recovers a missing session',async()=>{
  const f=fixture([401,401]);expect(await f.api.pingPrestart!()).toBe(false);expect(f.refreshes()).toBe(1);
  expect(f.api.status!()).toMatchObject({ok:false,code:'SESSION_REJECTED'});
  const g=fixture([200],null);expect(await g.api.pingPrestart!()).toBe(true);expect(g.refreshes()).toBe(1);
 });
});
