import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {webcrypto,randomUUID} from 'node:crypto';
import {runInNewContext} from 'node:vm';
const worker=readFileSync(new URL('../service-worker.js',import.meta.url),'utf8');
const code=worker.slice(worker.indexOf('const BROWSER_AGENT_KEY='),worker.indexOf('// --- End browser agent 4.0.8 ---'));
const origin='https://example.com',root=origin+'/home',sales=origin+'/sales';
function fixture(initialStorage:Record<string,any>={},initialTabs=new Map<number,any>()){
 const storage:Record<string,any>=structuredClone(initialStorage),tabs=new Map<number,any>(initialTabs),events:string[]=[];
 const control={permission:true,owner:'user-a',marketplace:'',account:'store-a',captureCount:0,failCapture:false,failInspection:false,links:[sales,origin+'/checkout','https://other.com/sales'],navigationLinks:[] as string[],menuPasses:0,menuOpened:0,menuLinks:[] as string[][],readTabResults:[] as any[],readTabCalls:0,filterSignature:'',captureScopes:[] as string[],heldFilter:'period=30d',queuedCapture:false,receiptMetadata:false,receiptComplete:false,receiptQueries:0,webSent:false,apiCalls:0,apiAnswer:'LISTINGS',webAvailable:false,webAnswer:'LISTINGS',finishAck:false,finishCalls:0,claimCalls:0};
 let seq=0;
 const ctx={URL,TextEncoder,visionRunning:false,GEMINI_VISION_URL:'https://gemini.google.com/app',geminiWebRead:()=>null,crypto:{subtle:webcrypto.subtle,randomUUID},setTimeout:(f:()=>void)=>f(),
  chrome:{storage:{local:{get:async(k:string)=>({[k]:structuredClone(storage[k])}),set:async(o:Record<string,any>)=>Object.assign(storage,structuredClone(o))}},permissions:{contains:async({origins}:any)=>origins[0].includes('gemini.google.com')?control.webAvailable:control.permission},tabs:{get:async(id:number)=>{if(!tabs.has(id))throw Error('missing');return tabs.get(id);},create:async({url}:any)=>{const t={id:++seq,url,active:false,status:'complete'};tabs.set(t.id,t);return t;},remove:async(id:number)=>{tabs.delete(id);}},scripting:{executeScript:async({func,args}:any)=>{if(func.name==='browserAgentWebPrepare')return [{result:true}];if(func.name==='browserAgentWebSend'){control.webSent=true;return [{result:{sent:true}}];}if(func.name==='geminiWebRead')return [{result:control.webAnswer}];if(control.failInspection)throw Error('offline');if(func.name==='browserAgentReadTab'){control.readTabCalls++;if(args?.[3]){control.filterSignature='';return [{result:{ok:true}}];}const result=control.readTabResults.shift()??{ok:true,opened:false,links:[]};if(result.held)control.filterSignature=control.heldFilter;return [{result}];}if(func.name==='browserAgentInspect'&&args?.[1]){const links=control.menuLinks[control.menuPasses++]??[];if(links.length)control.menuOpened++;return [{result:{blocked:false,links,navigationLinks:links,opened:links.length?1:0,openedKey:links.length?'menu-'+control.menuPasses:null,shape:[['MAIN','',2]],controls:{menus:2,buttons:3,fields:4,filters:1}}}];}return [{result:{blocked:false,links:control.links,navigationLinks:control.navigationLinks,shape:[['MAIN','',2]],controls:{menus:2,buttons:3,fields:4,filters:1}}}];}}},
  callHttp:async()=>{control.apiCalls++;return {ok:true,result:{ok:true,category:control.apiAnswer}};},
  callService:async(method:string,p:any)=>{if(method==='director.collection.finish'){control.finishCalls++;return control.finishAck?{ok:true,result:{ok:true,status:'REVIEW'}}:{ok:false};}if(method==='director.collection.claim'){control.claimCalls++;return {ok:true,result:{job:null}};}if(method==='capture.receipt.status'){control.receiptQueries++;return {ok:true,result:{ok:true,complete:control.receiptComplete}};}if(method==='account.list')return {ok:true,result:[{id:'store-a',is_active:1,verified_by_user:1}]};if(p.ownerId&&p.ownerId!==control.owner)return {ok:false};events.push(p.event);return {ok:true,result:{ok:true,ownerId:control.owner}};},
  waitForTabComplete:async()=>{},marketplaceOf:()=>control.marketplace,AUTHORIZED_AREA_KINDS:new Set(['seller_dashboard']),readCapturePageInfo:async(id:number)=>({ok:true,accountId:control.account,pageKind:'seller_dashboard',url:tabs.get(id).url,filterSignature:control.filterSignature}),
  captureTab:async(_id:number,expected:any)=>{if(control.receiptMetadata&&expected.onPrepared)await expected.onPrepared({captureKey:expected.captureKey,receiptMethods:['capture.ingest','voc.ingestBatch']});control.captureCount++;control.captureScopes.push(expected.filterSignature);if(control.failCapture)throw Error('uncertain');return control.queuedCapture?{ok:false,queued:true,...(control.receiptMetadata?{captureKey:expected.captureKey,receiptMethods:['capture.ingest','voc.ingestBatch']}:{})}:{ok:true};},
  api:{} as Record<string,(...args:any[])=>any>};
 runInNewContext(code+'\nObject.assign(api,{browserAgentUrl,browserAgentPlan,browserAgentCommand,browserAgentTick,browserAgentParsePlan,browserAgentControls,browserAgentPrompt,browserAgentHandoffDelay,directorBrowserTick});',ctx);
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

describe('read-only route inspection in isolated DOM',()=>{
 function element(attrs:Record<string,string>={},overrides:Record<string,any>={}):any{
  return {tagName:'BUTTON',textContent:'Relatórios',type:'button',children:[],disabled:false,form:null,
   getBoundingClientRect:()=>({width:100,height:30}),getClientRects:()=>[{}],
   getAttribute:(k:string)=>attrs[k]??null,hasAttribute:(k:string)=>k in attrs,
   matches:(selector:string)=>selector.includes('button'),closest:(selector:string)=>selector.includes('nav,aside')?{}:null,
   querySelector:()=>null,querySelectorAll:()=>[],...overrides};
 }
 function inspect(nodes:any[],forms:any[]){
  const context={URL,location:new URL(origin+'/sales'),innerWidth:1200,innerHeight:800,getComputedStyle:()=>({visibility:'visible',display:'block'}),
   document:{querySelector:()=>null,querySelectorAll:(selector:string)=>selector==='[data-href],[data-url],[data-route]'?nodes:selector==='form[method="get" i]'?forms:[]}};
  return runInNewContext(code+'\nbrowserAgentInspect(false,false,0,[],false,true)',context);
 }
 it('reads observed button targets without clicking or admitting foreign or action-labelled targets',()=>{
  const forbid=()=>{throw Error('no click expected');};
  const result=inspect([
   element({'data-route':'#/analytics'},{click:forbid}),
   element({'data-href':'/insights-center'},{click:forbid}),
   element({'data-url':'https://other.com/sales'},{click:forbid}),
   element({'data-url':'/reports'},{textContent:'Excluir',click:forbid}),
   element({'data-url':'/reports','data-route':'/sales'},{click:forbid})
  ],[]);
  expect(result.navigationLinks).toEqual([origin+'/sales#/analytics',origin+'/insights-center']);
 });
 it('builds bounded GET report filter variants without submitting the form or reading unsupported fields',()=>{
  const select=element({}, {name:'period',value:'7d',type:'select-one',matches:(s:string)=>s.includes('select:not([multiple])'),options:[{value:'7d',textContent:'7 dias'},{value:'30d',textContent:'30 dias'},{value:'delete',textContent:'Excluir'}]});
  const form=element({action:'/sales'},{elements:[select],submit:()=>{throw Error('no submit expected');}});
  const unsupported=element({action:'/sales'},{elements:[element({}, {name:'token',value:'secret',type:'text'})]});
  expect(inspect([], [form,unsupported]).navigationLinks).toEqual([origin+'/sales?period=7d',origin+'/sales?period=30d']);
 });
 it('explores and restores an explicitly linked ARIA tab',async()=>{
  let selected='a';const clicked:string[]=[];
  const aPanel=element({'aria-labelledby':'a'},{matches:(s:string)=>s==='[role="tabpanel"]',getClientRects:()=>selected==='a'?[{}]:[]});
  const bPanel=element({'aria-labelledby':'b'},{matches:(s:string)=>s==='[role="tabpanel"]',getClientRects:()=>selected==='b'?[{}]:[],querySelectorAll:()=>[element({}, {href:origin+'/reports'})]});
  const group=element();
  function tab(id:string,panelId:string){return element({}, {id,getAttribute:(k:string)=>k==='aria-controls'?panelId:k==='aria-selected'?String(selected===id):null,closest:(s:string)=>s==='[role="tablist"]'?group:null,matches:(s:string)=>s==='button',click:()=>{selected=id;clicked.push(id);}});}
  const a=tab('a','pa'),b=tab('b','pb');group.querySelectorAll=()=>[a,b];
  const context={URL,location:new URL(root),getComputedStyle:()=>({visibility:'visible'}),setTimeout:(f:()=>void)=>f(),document:{querySelector:()=>null,querySelectorAll:()=>[group],getElementById:(id:string)=>id==='pa'?aPanel:bPanel}};
  const result=await runInNewContext(code+'\nbrowserAgentReadTab('+JSON.stringify(root)+',[])',context);
  expect(result).toMatchObject({ok:true,opened:true,key:'b',links:[origin+'/reports']});expect(clicked).toEqual(['b','a']);expect(selected).toBe('a');
 });
});

describe('independent analytical captures',()=>{
 async function setup(f:ReturnType<typeof fixture>){
  f.control.marketplace='mercado_livre';f.control.links=[];
  f.control.readTabResults=[{ok:true,opened:true,held:true,key:'report',original:'overview',links:[]}];
  await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
  await f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root],maxPages:2,confirmed:true,explore:true,readTabs:true,collectTabs:true,accountId:'store-a'});
 }
 it('collects a distinct filter scope and the restored original separately',async()=>{
  const f=fixture();await setup(f);await f.api.browserAgentTick!();
  expect(f.control.captureScopes).toEqual(['period=30d','']);
  const s=await f.api.browserAgentCommand!('status');expect(s.job.results[0].tabCaptures).toEqual([{state:'CAPTURED',pageKind:'seller_dashboard',filterSignature:'period=30d'}]);
 });
 it('does not ingest another tab if its scope cannot be distinguished',async()=>{
  const f=fixture();await setup(f);f.control.heldFilter='';await f.api.browserAgentTick!();
  expect(f.control.captureScopes).toEqual(['']);expect((await f.api.browserAgentCommand!('status')).job.results[0].tabCaptures).toEqual([{state:'SCOPE_NOT_DISTINCT'}]);
 });
 it('pauses without duplicating an uncertain independent capture',async()=>{
  const f=fixture();await setup(f);f.control.queuedCapture=true;await f.api.browserAgentTick!();
  expect(f.control.captureCount).toBe(1);expect((await f.api.browserAgentCommand!('status')).job.status).toBe('PAUSED');
  await expect(f.api.browserAgentCommand!('resume')).rejects.toThrow('captura incerta');
  await f.api.browserAgentTick!();expect(f.control.captureCount).toBe(1);
 });
});

describe('adaptive route ranking',()=>{
 it('prioritizes successful routes and penalizes repeated no-data without admitting unsafe routes',()=>{
  const f=fixture(),a=origin+'/sales',b=origin+'/reports',c=origin+'/checkout';
  const memory=[{url:a,successes:0,failures:3},{url:b,successes:3,failures:0}];
  expect(f.api.browserAgentPlan!([a,b,c],[origin],[],'ALL',memory,'',null,[a,b,c],[c])).toEqual([b,a]);
 });
 it('uses visual corroboration only to rank already observed permitted links',()=>{
  const f=fixture(),a=origin+'/sales',b=origin+'/reports';
  expect(f.api.browserAgentPlan!([a,b],[origin],[],'ALL',[],'',null,[a,b],[a,origin+'/checkout'])).toEqual([a,b]);
 });
});

describe('bounded autonomous read recovery',()=>{
 it('continues to another approved route after an isolated inspection failure',async()=>{
  const f=fixture();await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
  await f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root,sales],maxPages:2,confirmed:true,autoRecover:true,maxRetries:1});
  f.control.failInspection=true;await f.api.browserAgentTick!();
  let s=await f.api.browserAgentCommand!('status');expect(s.job.status).toBe('RUNNING');expect(s.job.results[0].state).toBe('READ_FAILED');expect(s.job.queue).toEqual([sales]);
  f.control.failInspection=false;await f.api.browserAgentTick!();await f.api.browserAgentTick!();
  s=await f.api.browserAgentCommand!('status');expect(s.job.status).toBe('COMPLETE');expect(s.job.seen).toEqual([root,sales]);
 });
 it('does not skip an inspection failure involving a different store',async()=>{
  const f=fixture();f.control.marketplace='mercado_livre';f.control.account='other';
  await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
  await f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root,sales],maxPages:2,confirmed:true,autoRecover:true,maxRetries:1,accountId:'store-a'});
  f.control.failInspection=true;await f.api.browserAgentTick!();
  expect((await f.api.browserAgentCommand!('status')).job.status).toBe('PAUSED');expect(f.control.captureCount).toBe(0);
 });
});

it('pauses on a queued main capture without proceeding to another route or learning success',async()=>{
 const f=fixture();f.control.marketplace='mercado_livre';f.control.queuedCapture=true;
 await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
 await f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root,sales],maxPages:2,confirmed:true,accountId:'store-a',autoRecover:true});
 await f.api.browserAgentTick!();
 const s=await f.api.browserAgentCommand!('status');
 expect(s.job.status).toBe('PAUSED');expect(s.job.results[0].state).toBe('CAPTURE_PENDING');expect(s.job.queue).toEqual([sales]);expect(s.memory).toHaveLength(0);
 await expect(f.api.browserAgentCommand!('resume')).rejects.toThrow('captura incerta');
 await f.api.browserAgentTick!();expect(f.control.captureCount).toBe(1);
});

it('reconciles a queued main capture after all durable receipts without collecting twice',async()=>{
 const f=fixture();f.control.marketplace='mercado_livre';f.control.queuedCapture=true;f.control.receiptMetadata=true;
 await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
 await f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root,sales],maxPages:2,confirmed:true,accountId:'store-a'});
 await f.api.browserAgentTick!();let s=await f.api.browserAgentCommand!('status');
 expect(s.job.status).toBe('RUNNING');expect(s.job.pendingReceipt.methods).toEqual(['capture.ingest','voc.ingestBatch']);expect(s.job.seen).toEqual([]);
 await f.api.browserAgentTick!();expect(f.control.captureCount).toBe(1);expect(f.control.receiptQueries).toBe(1);
 f.control.receiptComplete=true;await f.api.browserAgentTick!();
 s=await f.api.browserAgentCommand!('status');expect(s.job.seen).toEqual([root]);expect(s.job.results[0].state).toBe('CAPTURED');expect(s.job.pendingReceipt).toBeNull();expect(f.control.captureCount).toBe(1);
 f.control.queuedCapture=false;await f.api.browserAgentTick!();await f.api.browserAgentTick!();expect((await f.api.browserAgentCommand!('status')).job.status).toBe('COMPLETE');expect(f.control.captureCount).toBe(2);
});


describe('4.2.2 durable recovery',()=>{
 it('recovers after worker loss between a write and its response without a second capture',async()=>{
  const f=fixture();f.control.marketplace='mercado_livre';f.control.receiptMetadata=true;f.control.failCapture=true;
  await start(f,'store-a');await f.api.browserAgentTick!();
  expect(f.control.captureCount).toBe(1);
  expect(f.storage['mi.browserAgent.v1'].job.pendingReceipt.methods).toHaveLength(2);
  const g=fixture(f.storage,f.tabs);g.control.marketplace='mercado_livre';g.control.receiptComplete=true;
  await g.api.browserAgentTick!();
  expect(g.control.captureCount).toBe(0);
  expect(g.storage['mi.browserAgent.v1'].job.seen).toEqual([root]);
  expect(g.storage['mi.browserAgent.v1'].memory[0].successes).toBe(1);
 });
 it('reconciles independent report tabs and restores original scope after a worker restart',async()=>{
  const f=fixture();f.control.marketplace='mercado_livre';f.control.links=[];f.control.receiptMetadata=true;f.control.queuedCapture=true;
  f.control.readTabResults=[{ok:true,opened:true,held:true,key:'report',original:'overview',links:[]}];
  await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
  await f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root],maxPages:1,confirmed:true,readTabs:true,collectTabs:true,accountId:'store-a'});
  await f.api.browserAgentTick!();
  expect(f.storage['mi.browserAgent.v1'].job.pendingReceipt).toMatchObject({kind:'TAB',filterSignature:'period=30d'});
  const g=fixture(f.storage,f.tabs);g.control.marketplace='mercado_livre';g.control.filterSignature='period=30d';
  await g.api.browserAgentTick!();expect(g.control.captureCount).toBe(0);expect(g.control.filterSignature).toBe('period=30d');
  g.control.receiptComplete=true;await g.api.browserAgentTick!();
  expect(g.control.filterSignature).toBe('');expect(g.control.captureCount).toBe(0);
  expect(g.storage['mi.browserAgent.v1'].job.tabProgress.results[0].state).toBe('CAPTURED');
  await g.api.browserAgentTick!();await g.api.browserAgentTick!();
  expect(g.control.captureScopes).toEqual(['']);expect(g.storage['mi.browserAgent.v1'].job.status).toBe('COMPLETE');
 });
 it('never restores or captures a report after a store or permission change',async()=>{
  for(const change of ['store','permission']){
   const f=fixture();f.control.marketplace='mercado_livre';f.control.receiptMetadata=true;f.control.queuedCapture=true;
   f.control.readTabResults=[{ok:true,opened:true,held:true,key:'report',original:'overview',links:[]}];
   await f.api.browserAgentCommand!('siteAdd',{origin,confirmed:true});
   await f.api.browserAgentCommand!('start',{goal:'ALL',seeds:[root],maxPages:1,confirmed:true,readTabs:true,collectTabs:true,accountId:'store-a'});
   await f.api.browserAgentTick!();const readCalls=f.control.readTabCalls;f.control.receiptComplete=true;
   if(change==='store')f.control.account='other';else f.control.permission=false;
   await f.api.browserAgentTick!();
   expect(f.control.readTabCalls).toBe(readCalls);expect(f.control.captureCount).toBe(1);expect(f.storage['mi.browserAgent.v1'].job.status).toBe('PAUSED');
  }
 });
});

 describe('opt-in manual handoff checkpoint',()=>{
  it('preserves existing jobs and Director; expires without extending the deadline',()=>{
   const f=fixture(),delay=f.api.browserAgentHandoffDelay!;
   expect(delay({seen:[]},100)).toBe(0);
   expect(delay({seen:[],handoffOffer:true,directorJob:true},100)).toBe(0);
   for(const key of ['handoffDetached','captureStarted','pendingReceipt','tabProgress','planPending'])expect(delay({seen:[],handoffOffer:true,[key]:true},100)).toBe(0);
   expect(delay({seen:[root],handoffOffer:true},100)).toBe(0);
   const job={seen:[],handoffOffer:true};expect(delay(job,100)).toBe(15000);
   expect(delay(job,101)).toBe(14999);expect(delay(job,15100)).toBe(0);expect(delay(job,16000)).toBe(0);
  });
  it('does not opt in unless explicitly requested',async()=>{
   const f=fixture();await start(f);expect((await f.api.browserAgentCommand!('status')).job.handoffOffer).toBe(false);
   await f.api.browserAgentTick!();expect((await f.api.browserAgentCommand!('status')).job.seen).toEqual([root]);
  });
 });

it('oferta do Director depende de aba previamente verificada e não prorroga prazo',()=>{
 const {api}=fixture();const delay=api.browserAgentHandoffDelay!;
 const j={directorJob:true,directorHandoffReady:true,seen:[]};
 expect(delay(j,100)).toBe(15000);expect(delay(j,15100)).toBe(0);
 expect(delay({...j,pendingReceipt:{}},101)).toBe(0);
 expect(delay({...j,directorHandoffReady:false},101)).toBe(0);
});

it('releases reviewed Director work only after durable service acknowledgement, keeps checkpoint and does not replay',async()=>{
 const f=fixture();await start(f,'store-a');
 const saved=f.storage['mi.browserAgent.v1'].job;
 Object.assign(saved,{directorJob:true,status:'PAUSED',captureStarted:root,pendingReceipt:{captureKey:'a'.repeat(64),methods:['capture.ingest']},handoffDetached:false});
 const id=saved.id;
 await f.api.directorBrowserTick!();
 expect(f.control.claimCalls).toBe(0);expect(f.storage['mi.browserAgent.v1'].job.status).toBe('PAUSED');
 const g=fixture(f.storage);g.control.finishAck=true;
 await g.api.directorBrowserTick!();
 const state=g.storage['mi.browserAgent.v1'];
 expect(state.job.status).toBe('STOPPED');expect(state.job.directorTerminalAcknowledged).toBe('REVIEW');
 expect(state.directorReviews).toEqual([expect.objectContaining({id,accountId:'store-a',pendingReceipt:expect.objectContaining({captureKey:'a'.repeat(64)})})]);
 expect(g.control.claimCalls).toBe(1);expect(g.control.captureCount).toBe(0);
 await g.api.directorBrowserTick!();expect(g.control.finishCalls).toBe(1);expect(g.control.claimCalls).toBe(2);
});
