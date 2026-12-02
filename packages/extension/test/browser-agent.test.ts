import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {webcrypto,randomUUID} from 'node:crypto';
import {runInNewContext} from 'node:vm';
const worker=readFileSync(new URL('../service-worker.js',import.meta.url),'utf8');
const code=worker.slice(worker.indexOf('const BROWSER_AGENT_KEY='),worker.indexOf('// --- End browser agent 4.0.8 ---'));
const origin='https://example.com',root=origin+'/home',sales=origin+'/sales';
function fixture(){
 const storage:Record<string,any>={},tabs=new Map<number,any>(),events:string[]=[];
 const control={permission:true,owner:'user-a',marketplace:'',account:'store-a',captureCount:0,failCapture:false,failInspection:false,links:[sales,origin+'/checkout','https://other.com/sales'],navigationLinks:[] as string[],menuPasses:0,menuOpened:0,menuLinks:[] as string[][],readTabResults:[] as any[],readTabCalls:0,webSent:false,apiCalls:0,apiAnswer:'LISTINGS',webAvailable:false,webAnswer:'LISTINGS'};
 let seq=0;
 const ctx={URL,TextEncoder,visionRunning:false,GEMINI_VISION_URL:'https://gemini.google.com/app',geminiWebRead:()=>null,crypto:{subtle:webcrypto.subtle,randomUUID},setTimeout:(f:()=>void)=>f(),
  chrome:{storage:{local:{get:async(k:string)=>({[k]:structuredClone(storage[k])}),set:async(o:Record<string,any>)=>Object.assign(storage,structuredClone(o))}},permissions:{contains:async({origins}:any)=>origins[0].includes('gemini.google.com')?control.webAvailable:control.permission},tabs:{get:async(id:number)=>{if(!tabs.has(id))throw Error('missing');return tabs.get(id);},create:async({url}:any)=>{const t={id:++seq,url,active:false,status:'complete'};tabs.set(t.id,t);return t;},remove:async(id:number)=>{tabs.delete(id);}},scripting:{executeScript:async({func,args}:any)=>{if(func.name==='browserAgentWebPrepare')return [{result:true}];if(func.name==='browserAgentWebSend'){control.webSent=true;return [{result:{sent:true}}];}if(func.name==='geminiWebRead')return [{result:control.webAnswer}];if(control.failInspection)throw Error('offline');if(func.name==='browserAgentReadTab'){control.readTabCalls++;return [{result:control.readTabResults.shift()??{ok:true,opened:false,links:[]}}];}if(func.name==='browserAgentInspect'&&args?.[1]){const links=control.menuLinks[control.menuPasses++]??[];if(links.length)control.menuOpened++;return [{result:{blocked:false,links,navigationLinks:links,opened:links.length?1:0,openedKey:links.length?'menu-'+control.menuPasses:null,shape:[['MAIN','',2]],controls:{menus:2,buttons:3,fields:4,filters:1}}}];}return [{result:{blocked:false,links:control.links,navigationLinks:control.navigationLinks,shape:[['MAIN','',2]],controls:{menus:2,buttons:3,fields:4,filters:1}}}];}}},
  callHttp:async()=>{control.apiCalls++;return {ok:true,result:{ok:true,category:control.apiAnswer}};},
  callService:async(method:string,p:any)=>{if(method==='account.list')return {ok:true,result:[{id:'store-a',is_active:1,verified_by_user:1}]};if(p.ownerId&&p.ownerId!==control.owner)return {ok:false};events.push(p.event);return {ok:true,result:{ok:true,ownerId:control.owner}};},
  waitForTabComplete:async()=>{},marketplaceOf:()=>control.marketplace,AUTHORIZED_AREA_KINDS:new Set(['seller_dashboard']),readCapturePageInfo:async(id:number)=>({ok:true,accountId:control.account,pageKind:'seller_dashboard',url:tabs.get(id).url,filterSignature:''}),
  captureTab:async()=>{control.captureCount++;if(control.failCapture)throw Error('uncertain');return {ok:true};},
  api:{} as Record<string,(...args:any[])=>any>};
 runInNewContext(code+'\nObject.assign(api,{browserAgentUrl,browserAgentPlan,browserAgentCommand,browserAgentTick,browserAgentParsePlan,browserAgentControls,browserAgentPrompt});',ctx);
 return {storage,tabs,events,control,api:ctx.api};
}
async function start(f:ReturnType<typeof fixture>,accountId?:string){
 await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
 await f.api.browserAgentCommand!('start',{goal:'SALES',seeds:[root],maxPages:2,confirmed:true,accountId});
}
describe('autonomous browser agent 4.0.8',()=>{
 it('accepts only exact authorized origin and read links, rejecting credentials and sensitive actions',()=>{
  const {api}=fixture();expect(api.browserAgentUrl!(root,[origin])).toBe(root);
  expect(api.browserAgentUrl!(origin+'/unknown',[origin])).toBeNull();
  expect(api.browserAgentUrl!(origin+'/unknown',[origin],true)).toBe(origin+'/unknown');
  for(const u of [origin+'/checkout',origin+'/sales?token=x','https://example.com.evil/sales','http://example.com/sales','https://user@example.com/sales',origin+'/sales/%2e%2e/delete'])expect(api.browserAgentUrl!(u,[origin],true)).toBeNull();
  expect(api.browserAgentPlan!([origin+'/products',sales,origin+'/checkout',sales],[origin],[],'SALES')).toEqual([sales,origin+'/products']);
 });
 it('persists progress, follows read links, supports pause/resume and completes',async()=>{
  const f=fixture();await start(f);await f.api.browserAgentTick!();
  let s=await f.api.browserAgentCommand!('status');expect(s.job.results[0].state).toBe('STRUCTURE_ONLY');expect(s.job.queue).toEqual([sales]);
  await f.api.browserAgentCommand!('pause');await f.api.browserAgentTick!();
  expect((await f.api.browserAgentCommand!('status')).job.seen).toEqual([root]);
  await f.api.browserAgentCommand!('resume');await f.api.browserAgentTick!();await f.api.browserAgentTick!();
  s=await f.api.browserAgentCommand!('status');expect(s.job.status).toBe('COMPLETE');expect(s.job.seen).toEqual([root,sales]);expect(f.tabs.size).toBe(0);expect(f.events).toContain('OPEN');expect(s.memory).toHaveLength(2);
 });
 it('does not navigate after browser permission revoked',async()=>{
  const f=fixture();await start(f);f.control.permission=false;await f.api.browserAgentTick!();
  expect((await f.api.browserAgentCommand!('status')).job.status).toBe('PAUSED');expect(f.tabs.size).toBe(0);
 });
 it('does not capture another store and does not replay uncertain writes',async()=>{
  const f=fixture();f.control.marketplace='mercado_livre';await start(f,'store-a');f.control.account='different';await f.api.browserAgentTick!();expect(f.control.captureCount).toBe(0);
  const g=fixture();g.control.marketplace='mercado_livre';g.control.failCapture=true;await start(g,'store-a');await g.api.browserAgentTick!();
  expect(g.control.captureCount).toBe(1);await expect(g.api.browserAgentCommand!('resume')).rejects.toThrow('captura incerta');await g.api.browserAgentTick!();expect(g.control.captureCount).toBe(1);
 });
 it('stops locally even after the service user changes',async()=>{
  const f=fixture();await start(f);f.control.owner='other';await expect(f.api.browserAgentCommand!('status')).rejects.toThrow();await f.api.browserAgentCommand!('stop');expect(f.storage['mi.browserAgent.v1'].job.status).toBe('STOPPED');
 });
});

describe('4.0.9 guided planning',()=>{
 it('ranks custom objectives locally and rejects any nonliteral model output',()=>{
  const {api}=fixture();expect(api.browserAgentPlan!([sales,origin+'/inventory'],[origin],[],'CUSTOM',[],'inventory')).toEqual([origin+'/inventory',sales]);
  expect(api.browserAgentParsePlan!('SALES',['SALES','STOCK'])).toBe('SALES');
  expect(api.browserAgentParsePlan!('SALES; click checkout',['SALES','STOCK'])).toBeNull();
  expect(api.browserAgentParsePlan!('ADS',['SALES','STOCK'])).toBeNull();
  expect(api.browserAgentControls!({menus:999,buttons:-1,fields:4,filters:1})).toEqual({menus:120,buttons:0,fields:4,filters:1});
 });
 async function guided(f:ReturnType<typeof fixture>,web:boolean,accountId?:string){
  f.control.links=[sales,origin+'/products'];
  await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
  await f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root],maxPages:2,confirmed:true,confirmedExternal:true,aiWeb:web,aiApi:true,maxAi:1,accountId});
 }
 it('uses Web first and does not use API after an uncertain Web submission',async()=>{
  const f=fixture();f.control.webAvailable=true;await guided(f,true);await f.api.browserAgentTick!();
  expect(f.control.webSent).toBe(true);expect(f.control.apiCalls).toBe(0);
  expect((await f.api.browserAgentCommand!('status')).job.results[0]).toMatchObject({planSource:'WEB',category:'LISTINGS'});
  const g=fixture();g.control.webAvailable=true;g.control.webAnswer='unrecognized';await guided(g,true);await g.api.browserAgentTick!();
  expect(g.control.webSent).toBe(true);expect(g.control.apiCalls).toBe(0);expect((await g.api.browserAgentCommand!('status')).job.results[0].planSource).toBe('UNCERTAIN');
 });
 it('uses permitted API fallback and validates memory only after confirmed capture',async()=>{
  const f=fixture();f.control.marketplace='mercado_livre';await guided(f,true,'store-a');await f.api.browserAgentTick!();
  let s=await f.api.browserAgentCommand!('status');expect(f.control.apiCalls).toBe(1);expect(s.job.results[0]).toMatchObject({planSource:'API',category:'LISTINGS'});expect(s.memory[0].validatedCategory).toBeUndefined();
  await f.api.browserAgentTick!();s=await f.api.browserAgentCommand!('status');expect(s.memory.find((m:any)=>m.url===root).validatedCategory).toBe('LISTINGS');expect(f.control.apiCalls).toBe(1);
 });
 it('requires explicit consent before enabling external planning',async()=>{
  const f=fixture();await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
  await expect(f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root],maxPages:1,confirmed:true,aiApi:true,maxAi:1})).rejects.toThrow('confirme o planejamento externo');
 });
});

describe('expanded read navigation',()=>{
 it('allows bounded report filters and hash routes while rejecting sensitive parameters and paths',()=>{
  const {api}=fixture();
  for(const path of ['/sales?page=2&start_date=2026-11-01','/home#/analytics?period=30d','/sales?sort=price&order=desc'])expect(api.browserAgentUrl!(origin+path,[origin])).toBe(origin+path);
  for(const path of ['/sales?token=x','/sales?next=checkout','/sales?page=1&page=2','/sales?status=delete','/home#/checkout','/home#//other.com/sales','/sales?accountId=2','/sales?period=%2Fcheckout','/alterar','/sales#/excluir'])expect(api.browserAgentUrl!(origin+path,[origin],true)).toBeNull();
 });
 it('learns previously unknown menu routes only with discovery enabled and rejects forbidden and foreign links',async()=>{
  const f=fixture(),unknown=origin+'/insights-center';
  f.control.links=[unknown,origin+'/arbitrary',origin+'/checkout'];
  f.control.navigationLinks=[unknown,origin+'/checkout','https://other.com/insights-center'];
  await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
  await f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root],maxPages:2,confirmed:true,explore:true});
  await f.api.browserAgentTick!();
  let s=await f.api.browserAgentCommand!('status');expect(s.job.queue).toEqual([unknown]);
  await f.api.browserAgentTick!();s=await f.api.browserAgentCommand!('status');
  expect(s.job.seen).toEqual([root,unknown]);
 });
 it('keeps legacy strict discovery unless explicitly enabled',async()=>{
  const f=fixture();f.control.links=[origin+'/insights-center'];f.control.navigationLinks=[origin+'/insights-center'];
  await start(f);await f.api.browserAgentTick!();expect((await f.api.browserAgentCommand!('status')).job.queue).toEqual([]);
 });
});

it('expands multiple menus within the configured limit and preserves discovered links',async()=>{
 const f=fixture();f.control.links=[];f.control.menuLinks=[[origin+'/insights-center'],[origin+'/metrics-center'],[origin+'/third-center']];
 await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
 await f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root],maxPages:4,confirmed:true,explore:true,menus:true,maxMenus:2});
 await f.api.browserAgentTick!();
 expect(f.control.menuPasses).toBe(2);expect(f.control.menuOpened).toBe(2);
 expect((await f.api.browserAgentCommand!('status')).job.queue).toEqual([origin+'/insights-center',origin+'/metrics-center']);
 expect(f.events.filter(e=>e==='DISCLOSURE')).toHaveLength(2);
});

describe('reversible analytical tab exploration',()=>{
 async function setupTab(f:ReturnType<typeof fixture>,accountId?:string){
  f.control.marketplace='mercado_livre';f.control.links=[];
  await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
  await f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root],maxPages:3,confirmed:true,explore:true,readTabs:true,readRoutes:true,accountId});
 }
 it('discovers destinations from a restored analytical tab and then captures original context',async()=>{
  const f=fixture();await setupTab(f,'store-a');
  f.control.readTabResults=[{ok:true,opened:true,key:'report',links:[origin+'/insights-center',origin+'/checkout','https://other.com/insights']}];
  await f.api.browserAgentTick!();
  expect(f.control.readTabCalls).toBe(2);expect(f.control.captureCount).toBe(1);
  expect((await f.api.browserAgentCommand!('status')).job.queue).toEqual([origin+'/insights-center']);
 });
 it('does not capture when restoring the original analytical tab fails',async()=>{
  const f=fixture();await setupTab(f,'store-a');
  f.control.readTabResults=[{ok:false,reason:'TAB_RESTORE_FAILED'}];
  await f.api.browserAgentTick!();
  expect(f.control.captureCount).toBe(0);
  expect((await f.api.browserAgentCommand!('status')).job.status).toBe('PAUSED');
 });
 it('does not click same-document tabs without a verified store',async()=>{
  const f=fixture();await setupTab(f);
  await f.api.browserAgentTick!();expect(f.control.readTabCalls).toBe(0);
 });
});
