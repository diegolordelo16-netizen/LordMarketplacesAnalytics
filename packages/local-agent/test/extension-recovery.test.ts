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
