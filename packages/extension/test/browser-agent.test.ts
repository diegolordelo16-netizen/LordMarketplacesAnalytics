import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {webcrypto,randomUUID} from 'node:crypto';
import {runInNewContext} from 'node:vm';
const worker=readFileSync(new URL('../service-worker.js',import.meta.url),'utf8');
const code=worker.slice(worker.indexOf('const BROWSER_AGENT_KEY='),worker.indexOf('// --- End browser agent 4.0.8 ---'));
const origin='https://example.com',root=origin+'/home',sales=origin+'/sales';
function fixture(){
 const storage:Record<string,any>={},tabs=new Map<number,any>(),events:string[]=[];
 const control={permission:true,owner:'user-a',marketplace:'',account:'store-a',captureCount:0,failCapture:false,failInspection:false};
 let seq=0;
 const ctx={URL,TextEncoder,crypto:{subtle:webcrypto.subtle,randomUUID},setTimeout:(f:()=>void)=>f(),
  chrome:{storage:{local:{get:async(k:string)=>({[k]:structuredClone(storage[k])}),set:async(o:Record<string,any>)=>Object.assign(storage,structuredClone(o))}},permissions:{contains:async()=>control.permission},tabs:{get:async(id:number)=>{if(!tabs.has(id))throw Error('missing');return tabs.get(id);},create:async({url}:any)=>{const t={id:++seq,url,active:false,status:'complete'};tabs.set(t.id,t);return t;},remove:async(id:number)=>{tabs.delete(id);}},scripting:{executeScript:async()=>{if(control.failInspection)throw Error('offline');return [{result:{blocked:false,links:[sales,origin+'/checkout','https://other.com/sales'],shape:[['MAIN','',2]]}}];}}},
  callService:async(method:string,p:any)=>{if(method==='account.list')return {ok:true,result:[{id:'store-a',is_active:1,verified_by_user:1}]};if(p.ownerId&&p.ownerId!==control.owner)return {ok:false};events.push(p.event);return {ok:true,result:{ok:true,ownerId:control.owner}};},
  waitForTabComplete:async()=>{},marketplaceOf:()=>control.marketplace,AUTHORIZED_AREA_KINDS:new Set(['seller_dashboard']),readCapturePageInfo:async(id:number)=>({ok:true,accountId:control.account,pageKind:'seller_dashboard',url:tabs.get(id).url,filterSignature:''}),
  captureTab:async()=>{control.captureCount++;if(control.failCapture)throw Error('uncertain');return {ok:true};},
  api:{} as Record<string,(...args:any[])=>any>};
 runInNewContext(code+'\nObject.assign(api,{browserAgentUrl,browserAgentPlan,browserAgentCommand,browserAgentTick});',ctx);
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
