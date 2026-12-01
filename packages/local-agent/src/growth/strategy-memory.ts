import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {reconciledPriceProfit} from './pricing-analytics';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
const shift=(s:string,n:number)=>new Date(Date.parse(s+'T00:00:00Z')+n*day).toISOString().slice(0,10);
const money=z.number().int().min(0).max(1000000000000);
export const strategyKinds=['PRICE','ADS','CONTENT','PROMOTION','ASSORTMENT','OPERATIONS','OTHER'] as const;
export const strategyPolicySchema=z.object({enabled:z.boolean(),maxStudies:z.number().int().min(1).max(100),maxWindowDays:z.number().int().min(1).max(90),maxWashoutDays:z.number().int().min(0).max(30),minOrders:z.number().int().min(1).max(1000000000),minProfitDeltaCents:money,minAfterMarginBps:z.number().int().min(0).max(10000)}).strict();
export type StrategyPolicy=z.infer<typeof strategyPolicySchema>;
export const defaultStrategy=():StrategyPolicy=>({enabled:false,maxStudies:30,maxWindowDays:30,maxWashoutDays:7,minOrders:10,minProfitDeltaCents:1000,minAfterMarginBps:1500});
export const strategyKey=(accountId:string)=>'lord_control:strategy_memory:'+JSON.stringify(accountId);
export const strategyInputSchema=z.object({listingId:z.string().min(1).max(200),kind:z.enum(strategyKinds),label:z.string().trim().min(1).max(120),description:z.string().trim().min(5).max(1000),actionReference:z.string().trim().min(5).max(400),actionDate:date,windowDays:z.number().int().min(1).max(90),washoutDays:z.number().int().min(0).max(30),confounders:z.string().trim().min(1).max(1000),sameScopeConfirmed:z.literal(true),allActionCostsIncluded:z.literal(true)}).strict();
export type StrategyInput=z.infer<typeof strategyInputSchema>;
const strategyRecord=z.object({id:z.string().uuid(),study:strategyInputSchema,updatedAt:z.string().datetime(),updatedBy:z.string().min(1)}).strict();
export type StrategyRecord=z.infer<typeof strategyRecord>;
const configSchema=z.object({revision:z.string().uuid(),policy:strategyPolicySchema,studies:z.array(strategyRecord).max(100)}).strict();
export function readStrategy(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',strategyKey(accountId));
 return r?configSchema.parse(JSON.parse(r.value_json)):{revision:null,policy:defaultStrategy(),studies:[] as StrategyRecord[]};
}
export function strategyWindows(s:StrategyInput){
 const before={from:shift(s.actionDate,-s.windowDays),to:shift(s.actionDate,-1)};
 // Exclude intervention day and optional additional washout days.
 const after={from:shift(s.actionDate,1+s.washoutDays),to:shift(s.actionDate,s.washoutDays+s.windowDays)};
 return {before,after};
}
export function validateStrategies(p:StrategyPolicy,studies:StrategyRecord[],now=new Date()){
 if(studies.length>p.maxStudies)throw Error('limite de estudos excedido');
 const byListing=new Map<string,Array<{from:string;to:string}>>();
 const ids=new Set<string>();
 for(const r of studies){
  if(ids.has(r.id))throw Error('estudo duplicado');ids.add(r.id);
  const s=r.study,w=strategyWindows(s);
  if(s.windowDays>p.maxWindowDays||s.washoutDays>p.maxWashoutDays||s.actionDate>now.toISOString().slice(0,10))throw Error('janela ou data da estratégia fora dos limites');
  const ranges=byListing.get(s.listingId)??[];
  if(ranges.some(x=>x.from<=w.after.to&&w.before.from<=x.to))throw Error('estudos ativos sobrepostos no mesmo anúncio; não duplique evidências');
  ranges.push({from:w.before.from,to:w.after.to});byListing.set(s.listingId,ranges);
 }
}
type Data=Record<string,unknown>;
const parse=(s:unknown):Data=>{try{const x:unknown=JSON.parse(String(s));return x&&typeof x==='object'&&!Array.isArray(x)?x as Data:{}}catch{return {}}};
const startKey=/^(start_date|date_from|data inicial|start date)$/;
const endKey=/^(end_date|date_to|data final|end date)$/;
const key=(id:string,from:string,to:string)=>JSON.stringify([id,from,to]);
type Obs={id:string;signature:string;metrics:Data;capturedAt:string};
export function indexStrategyObservations(raw:Data[],wanted:Set<string>){
 const result=new Map<string,Obs>();
 for(const r of raw){
  if(r.source_class!=='A_PRIMARY_UI')continue;
  const e=parse(r.evidence_json);if(e.coverageWarnings||typeof e.filtersAndPeriod!=='string')continue;
  const f=e.filtersAndPeriod.split('|').map(v=>v.split('='));
  if(f.some(x=>x.length!==2)||new Set(f.map(x=>x[0])).size!==f.length)continue;
  const a=f.filter(x=>startKey.test(x[0]??'')),b=f.filter(x=>endKey.test(x[0]??''));
  if(a.length!==1||b.length!==1)continue;
  const from=a[0]![1]!,to=b[0]![1]!,k=key(String(r.listing_id),from,to);
  if(!wanted.has(k)||result.has(k)||String(r.captured_at)<=to+'T23:59:59.999Z')continue;
  result.set(k,{id:String(r.id),signature:JSON.stringify(f.filter(x=>!startKey.test(x[0]??'')&&!endKey.test(x[0]??'')).sort((x,y)=>(x[0]??'').localeCompare(y[0]??''))),metrics:parse(r.metrics_json),capturedAt:String(r.captured_at)});
 }
 return result;
}
type Outcome={observationId:string;capturedAt:string;signature:string;orders:number|null;netRevenueCents:number|null;profitCents:number|null;financeId:string|null;financeSource:string|null};
const count=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null;
const cents=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?count(Math.round(v*100)):null;
function outcome(o:Obs|undefined,fin:Data[],scope:{accountId:string;listingId:string;start:string;end:string}):Outcome|null{
 if(!o)return null;
 const p=reconciledPriceProfit(fin,o.metrics,scope);
 return {observationId:o.id,capturedAt:o.capturedAt,signature:o.signature,orders:count(o.metrics.orders),netRevenueCents:cents(o.metrics.netRevenue),profitCents:p?.profitCents??null,financeId:p?.recordId??null,financeSource:p?.sourceClass??null};
}
export function classifyStrategy(before:Outcome|null,after:Outcome|null,p:StrategyPolicy){
 const blank={status:'INSUFFICIENT_EVIDENCE',profitDeltaCents:null as number|null,beforeMarginPct:null as number|null,afterMarginPct:null as number|null,marginDeltaPoints:null as number|null,causalProof:false};
 if(!before||!after||before.signature!==after.signature)return {...blank,status:'INCOMPATIBLE_OR_MISSING_WINDOWS'};
 if(before.orders===null||after.orders===null||before.orders<p.minOrders||after.orders<p.minOrders)return {...blank,status:'INSUFFICIENT_ORDERS'};
 if(before.profitCents===null||after.profitCents===null||before.netRevenueCents===null||after.netRevenueCents===null||before.netRevenueCents<=0||after.netRevenueCents<=0)return {...blank,status:'PROFIT_NOT_RECONCILED'};
 const delta=after.profitCents-before.profitCents;
 if(!Number.isSafeInteger(delta))return {...blank,status:'VALUE_OUT_OF_RANGE'};
 const bm=before.profitCents/before.netRevenueCents*100,am=after.profitCents/after.netRevenueCents*100;
 const status=after.profitCents<0?'OBSERVED_LOSS':delta<0?'OBSERVED_PROFIT_DECLINE':delta>0&&delta>=p.minProfitDeltaCents&&after.profitCents>0&&BigInt(after.profitCents)*10000n>=BigInt(after.netRevenueCents)*BigInt(p.minAfterMarginBps)?'OBSERVED_PROFIT_IMPROVEMENT':'BELOW_IMPROVEMENT_THRESHOLDS';
 return {...blank,status,profitDeltaCents:delta,beforeMarginPct:bm,afterMarginPct:am,marginDeltaPoints:am-bm};
}
export function strategyReport(db:LocalDatabase,accountId:string,cfg:ReturnType<typeof readStrategy>,now=new Date(),onlyId?:string){
 if(!cfg.policy.enabled)return {status:'DISABLED',rows:[],totalStudies:cfg.studies.length,remoteWritesEnabled:false};
 const studies=cfg.studies.filter(s=>!onlyId||s.id===onlyId),today=now.toISOString().slice(0,10),prepared=studies.map(r=>({...r,...strategyWindows(r.study)}));
 const ready=prepared.filter(r=>r.after.to<today),wanted=new Set(ready.flatMap(r=>[key(r.study.listingId,r.before.from,r.before.to),key(r.study.listingId,r.after.from,r.after.to)]));
 const ids=[...new Set(ready.map(r=>r.study.listingId))],marks=ids.map(()=>'?').join(','),starts=ready.map(r=>r.before.from).sort(),ends=ready.map(r=>r.after.to).sort();
 const raw=ids.length?db.rows<Data>(`SELECT s.* FROM listing_snapshots s JOIN listings l ON l.id=s.listing_id AND l.account_id=s.account_id WHERE s.account_id=? AND s.source_class='A_PRIMARY_UI' AND s.listing_id IN (${marks}) AND s.captured_at>? AND s.captured_at<=? ORDER BY s.captured_at DESC,s.id DESC LIMIT 50001`,accountId,...ids,starts[0]+'T23:59:59.999Z',now.toISOString()):[];
 if(raw.length>50000)throw Error('mais de 50000 capturas; reduza o escopo');
 const finance=ids.length?db.rows<Data>(`SELECT * FROM realized_profit_snapshots WHERE account_id=? AND listing_id IN (${marks}) AND period_start<=? AND period_end>=? LIMIT 50001`,accountId,...ids,ends[ends.length-1]+'T23:59:59.999Z',starts[0]+'T00:00:00.000Z'):[];
 if(finance.length>50000)throw Error('mais de 50000 registros financeiros; reduza o escopo');
 const obs=indexStrategyObservations(raw,wanted),finByListing=new Map<string,Data[]>();
 for(const f of finance){const k=String(f.listing_id),g=finByListing.get(k)??[];g.push(f);finByListing.set(k,g);}
 const rows=prepared.map(r=>{
  const one=(w:{from:string;to:string})=>{
   const start=w.from+'T00:00:00.000Z',end=w.to+'T23:59:59.999Z',listingId=r.study.listingId;
   const records=(finByListing.get(listingId)??[]).filter(f=>String(f.period_start)<=end&&String(f.period_end)>=start);
   return outcome(obs.get(key(listingId,w.from,w.to)),records,{accountId,listingId,start,end});
  };
  const before=one(r.before),after=one(r.after),result=classifyStrategy(before,after,cfg.policy);
  return {...r,beforeOutcome:before,afterOutcome:after,...result,status:r.after.to>=today?'AWAITING_CLOSED_WINDOW':result.status};
 }).sort((a,b)=>(b.profitDeltaCents??Number.MIN_SAFE_INTEGER)-(a.profitDeltaCents??Number.MIN_SAFE_INTEGER)||a.id.localeCompare(b.id));
 return {status:'AVAILABLE',rows,totalStudies:studies.length,remoteWritesEnabled:false};
}
