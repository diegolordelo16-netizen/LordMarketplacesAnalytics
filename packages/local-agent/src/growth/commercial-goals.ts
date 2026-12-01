import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
export const goalMetrics=['gmv','netRevenue','orders','units','visits'] as const;
export const goalPages=['seller_dashboard','seller_orders'] as const;
const startKey=/^(start_date|date_from|data inicial|start date)$/;
const endKey=/^(end_date|date_to|data final|end date)$/;
const filtersSchema=z.array(z.object({key:z.string().trim().min(1).max(100).regex(/^[^|=]+$/),value:z.string().trim().min(1).max(200).regex(/^[^|=]+$/)}).strict()).max(20).refine(x=>new Set(x.map(y=>y.key)).size===x.length&&x.every(y=>!startKey.test(y.key)&&!endKey.test(y.key)),'filtros duplicados ou datas reservadas');
export const goalPolicySchema=z.object({enabled:z.boolean(),maxGoals:z.number().int().min(1).max(50),maxPeriodDays:z.number().int().min(1).max(366),paceToleranceBps:z.number().int().min(0).max(5000)}).strict();
export type GoalPolicy=z.infer<typeof goalPolicySchema>;
export const defaultGoalPolicy=():GoalPolicy=>({enabled:false,maxGoals:20,maxPeriodDays:366,paceToleranceBps:1000});
export const goalKey=(accountId:string)=>'lord_control:commercial_goals:'+JSON.stringify(accountId);
export const goalInputSchema=z.object({label:z.string().trim().min(1).max(120),metric:z.enum(goalMetrics),pageKind:z.enum(goalPages),from:date,to:date,target:z.number().int().min(1).max(1000000000000),filters:filtersSchema,scopeReference:z.string().trim().min(5).max(400),scopeConfirmed:z.literal(true)}).strict().superRefine((g,c)=>{
 const n=(Date.parse(g.to)-Date.parse(g.from))/day;
 if(n<1||n>366)c.addIssue({code:'custom',message:'período UTC de 1–366 dias, fim exclusivo'});
 if(g.pageKind==='seller_orders'&&g.metric==='visits')c.addIssue({code:'custom',message:'visitas exigem dashboard'});
 if(!['gmv','netRevenue'].includes(g.metric)&&g.target>1000000000)c.addIssue({code:'custom',message:'meta de contagem excede limite'});
});
export type GoalInput=z.infer<typeof goalInputSchema>;
const goalRecord=z.object({id:z.string().uuid(),goal:goalInputSchema,updatedAt:z.string().datetime(),updatedBy:z.string().min(1)}).strict();
export type GoalRecord=z.infer<typeof goalRecord>;
const recordSchema=z.object({revision:z.string().uuid(),policy:goalPolicySchema,goals:z.array(goalRecord).max(50)}).strict();
export function readGoals(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',goalKey(accountId));
 return r?recordSchema.parse(JSON.parse(r.value_json)):{revision:null,policy:defaultGoalPolicy(),goals:[] as GoalRecord[]};
}
const filterSignature=(f:GoalInput['filters'])=>JSON.stringify(f.map(x=>[x.key,x.value]).sort((a,b)=>(a[0]??'').localeCompare(b[0]??'')));
const scopeKey=(g:GoalInput)=>JSON.stringify([g.metric,g.pageKind,g.from,g.to,filterSignature(g.filters)]);
export function validateGoalConfig(policy:GoalPolicy,goals:GoalRecord[]){
 if(goals.length>policy.maxGoals)throw Error('quantidade de metas acima do limite');
 if(new Set(goals.map(g=>g.id)).size!==goals.length||new Set(goals.map(g=>scopeKey(g.goal))).size!==goals.length)throw Error('meta duplicada no mesmo escopo, métrica e período');
 if(goals.some(g=>(Date.parse(g.goal.to)-Date.parse(g.goal.from))/day>policy.maxPeriodDays))throw Error('período de meta acima do limite');
}
type Raw={id:string;page_kind:string;captured_at:string;metrics_json:string;evidence_json:string};
const parse=(s:string):Record<string,unknown>=>{try{const x:unknown=JSON.parse(s);return x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{}}catch{return {}}};
export function goalObservationKey(page:string,from:string,toInclusive:string,signature:string){return JSON.stringify([page,from,toInclusive,signature]);}
export function indexGoalObservations(rows:Raw[],wanted:Set<string>){
 const out=new Map<string,Raw>();
 // Input ordered newest first; exact cumulative window, no summing captures.
 for(const r of rows){
  const e=parse(r.evidence_json);if(e.coverageWarnings||typeof e.filtersAndPeriod!=='string')continue;
  const f=e.filtersAndPeriod.split('|').map(v=>v.split('='));
  if(f.some(v=>v.length!==2)||new Set(f.map(v=>v[0])).size!==f.length)continue;
  const starts=f.filter(v=>startKey.test(v[0]??'')),ends=f.filter(v=>endKey.test(v[0]??''));
  if(starts.length!==1||ends.length!==1)continue;
  const from=starts[0]![1]!,to=ends[0]![1]!;
  if(!date.safeParse(from).success||!date.safeParse(to).success||from>to||r.captured_at<=to+'T23:59:59.999Z')continue;
  const sig=JSON.stringify(f.filter(v=>!startKey.test(v[0]??'')&&!endKey.test(v[0]??'')).sort((a,b)=>(a[0]??'').localeCompare(b[0]??'')));
  const k=goalObservationKey(r.page_kind,from,to,sig);
  if(wanted.has(k)&&!out.has(k))out.set(k,r);
 }
 return out;
}
function goalWindow(g:GoalInput,asOf:string){
 const end=asOf<g.to?asOf:g.to;
 const totalDays=(Date.parse(g.to)-Date.parse(g.from))/day;
 const elapsedDays=Math.max(0,(Date.parse(end)-Date.parse(g.from))/day);
 const remainingDays=totalDays-elapsedDays;
 const toInclusive=elapsedDays?new Date(Date.parse(end)-day).toISOString().slice(0,10):null;
 return {end,totalDays,elapsedDays,remainingDays,toInclusive,key:toInclusive?goalObservationKey(g.pageKind,g.from,toInclusive,filterSignature(g.filters)):null};
}
export function goalProgress(g:GoalInput,asOf:string,actual:number|null,p:GoalPolicy){
 const w=goalWindow(g,asOf);
 const target=g.target,expected=target*w.elapsedDays/w.totalDays;
 const base={...w,target,actual,expectedToDate:expected,progressPct:null as number|null,paceDelta:null as number|null,remainingTarget:null as number|null,requiredPerDay:null as number|null,linearProjection:null as number|null};
 if(!p.enabled)return {...base,status:'DISABLED'};
 if(w.elapsedDays===0)return {...base,actual:null,status:'NOT_STARTED'};
 if(actual===null||!Number.isSafeInteger(actual)||actual<0)return {...base,actual:null,status:'MISSING_EVIDENCE'};
 const remaining=Math.max(0,target-actual),completed=w.remainingDays===0;
 const behind=BigInt(actual)*BigInt(w.totalDays)*10000n<BigInt(target)*BigInt(w.elapsedDays)*BigInt(10000-p.paceToleranceBps);
 return {...base,actual,progressPct:actual/target*100,paceDelta:actual-expected,remainingTarget:remaining,requiredPerDay:completed?null:remaining/w.remainingDays,linearProjection:actual/w.elapsedDays*w.totalDays,status:completed?(actual>=target?'MET':'MISSED'):actual>=target?'REACHED_EARLY':behind?'BEHIND_PACE':'ON_PACE'};
}
export function goalReport(db:LocalDatabase,accountId:string,config:ReturnType<typeof readGoals>,asOf:string,now=new Date()){
 if(!date.safeParse(asOf).success||asOf>now.toISOString().slice(0,10))throw Error('fim UTC exclusivo inválido ou futuro');
 const {policy,goals}=config;
 if(!policy.enabled)return {status:'DISABLED',rows:[],totalGoals:goals.length,remoteWritesEnabled:false};
 const windows=goals.map(r=>goalWindow(r.goal,asOf)),wanted=new Set(windows.flatMap(w=>w.key?[w.key]:[]));
 const dates=windows.flatMap(w=>w.toInclusive?[w.toInclusive]:[]).sort();
 const raw=dates.length?db.rows<Raw>(`SELECT id,page_kind,captured_at,metrics_json,evidence_json FROM account_snapshots WHERE account_id=? AND page_kind IN ('seller_dashboard','seller_orders') AND source_class='A_PRIMARY_UI' AND captured_at>? AND captured_at<=? ORDER BY captured_at DESC,id DESC LIMIT 20001`,accountId,dates[0]+'T23:59:59.999Z',now.toISOString()):[];
 if(raw.length>20000)throw Error('mais de 20000 capturas; relatório não truncado silenciosamente');
 const index=indexGoalObservations(raw,wanted);
 const rows=goals.map((r,i)=>{
  const w=windows[i]!,e=w.key?index.get(w.key):undefined;
  const v=e?parse(e.metrics_json)[r.goal.metric]:null;
  const n=typeof v==='number'&&Number.isFinite(v)&&v>=0?(['gmv','netRevenue'].includes(r.goal.metric)?Math.round(v*100):v):null;
  const actual=n!==null&&Number.isSafeInteger(n)?n:null;
  return {...r,...goalProgress(r.goal,asOf,actual,policy),evidenceId:e?.id??null,capturedAt:e?.captured_at??null,sourceClass:e?'A_PRIMARY_UI':null};
 });
 return {status:'AVAILABLE',rows,totalGoals:goals.length,remoteWritesEnabled:false};
}
