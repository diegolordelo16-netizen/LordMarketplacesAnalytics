import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {indexStrategyObservations} from './strategy-memory';
import {reconciledPriceProfit} from './pricing-analytics';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
const shift=(s:string,n:number)=>new Date(Date.parse(s+'T00:00:00Z')+n*day).toISOString().slice(0,10);
export const launchIntelPolicySchema=z.object({enabled:z.boolean(),windowDays:z.number().int().min(7).max(90),maxListings:z.number().int().min(1).max(100),minOrders:z.number().int().min(1).max(1000000000),minMarginBps:z.number().int().min(0).max(10000),minGrowthPct:z.number().finite().min(0).max(1000),minCohortListings:z.number().int().min(2).max(100)}).strict();
export type LaunchIntelPolicy=z.infer<typeof launchIntelPolicySchema>;
export const defaultLaunchIntel=():LaunchIntelPolicy=>({enabled:false,windowDays:14,maxListings:50,minOrders:10,minMarginBps:1500,minGrowthPct:10,minCohortListings:3});
export const launchIntelKey=(accountId:string)=>'lord_control:launch_intelligence:'+JSON.stringify(accountId);
export const launchIntelInputSchema=z.object({listingId:z.string().min(1).max(200),date,reference:z.string().trim().min(5).max(400),scopeConfirmed:z.literal(true)}).strict();
export type LaunchIntelInput=z.infer<typeof launchIntelInputSchema>;
const recordSchema=z.object({id:z.string().uuid(),launch:launchIntelInputSchema,updatedAt:z.string().datetime(),updatedBy:z.string().min(1)}).strict();
export type LaunchIntelRecord=z.infer<typeof recordSchema>;
const configSchema=z.object({revision:z.string().uuid(),policy:launchIntelPolicySchema,launches:z.array(recordSchema).max(100)}).strict();
export function readLaunchIntel(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',launchIntelKey(accountId));
 return r?configSchema.parse(JSON.parse(r.value_json)):{revision:null,policy:defaultLaunchIntel(),launches:[] as LaunchIntelRecord[]};
}
export function validateLaunchIntel(p:LaunchIntelPolicy,rows:LaunchIntelRecord[],now=new Date()){
 if(rows.length>p.maxListings)throw Error('limite de lançamentos excedido');
 if(new Set(rows.map(r=>r.id)).size!==rows.length||new Set(rows.map(r=>r.launch.listingId)).size!==rows.length)throw Error('lançamento duplicado por anúncio');
 if(rows.some(r=>r.launch.date>now.toISOString().slice(0,10)))throw Error('data de lançamento futura');
}
export function launchIntelWindows(s:LaunchIntelInput,p:LaunchIntelPolicy){
 return [{from:s.date,to:shift(s.date,p.windowDays-1)},{from:shift(s.date,p.windowDays),to:shift(s.date,2*p.windowDays-1)}] as const;
}
type Data=Record<string,unknown>;
type Obs=ReturnType<typeof indexStrategyObservations> extends Map<string,infer V>?V:never;
const count=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null;
const cents=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?count(Math.round(v*100)):null;
const key=(id:string,w:{from:string;to:string})=>JSON.stringify([id,w.from,w.to]);
function outcome(o:Obs|undefined,fin:Data[],scope:{accountId:string;listingId:string;start:string;end:string}){
 if(!o)return null;
 const orders=count(o.metrics.orders),visits=count(o.metrics.visits),units=count(o.metrics.units),gmvCents=cents(o.metrics.gmv),netRevenueCents=cents(o.metrics.netRevenue);
 const profit=reconciledPriceProfit(fin,o.metrics,scope);
 return {observationId:o.id,capturedAt:o.capturedAt,signature:o.signature,orders,visits,units,gmvCents,netRevenueCents,conversionPct:orders!==null&&visits!==null&&visits>0&&orders<=visits?orders/visits*100:null,profitCents:profit?.profitCents??null,marginPct:profit&&netRevenueCents!==null&&netRevenueCents>0?profit.profitCents/netRevenueCents*100:null,financeId:profit?.recordId??null,financeSource:profit?.sourceClass??null};
}
export type LaunchOutcome=NonNullable<ReturnType<typeof outcome>>;
export function classifyLaunchIntel(first:LaunchOutcome|null,second:LaunchOutcome|null,p:LaunchIntelPolicy,closed:[boolean,boolean]){
 const blank={status:'INSUFFICIENT_EVIDENCE',unitGrowthPct:null as number|null,profitDeltaCents:null as number|null,comparable:false};
 if(!closed[0])return {...blank,status:'AWAITING_FIRST_WINDOW'};
 if(!first)return blank;
 if(!closed[1])return {...blank,status:'AWAITING_SECOND_WINDOW'};
 if(!second||first.signature!==second.signature)return {...blank,status:'INCOMPATIBLE_OR_MISSING_WINDOWS'};
 const growth=first.units!==null&&first.units>0&&second.units!==null?(second.units-first.units)/first.units*100:null;
 const delta=first.profitCents!==null&&second.profitCents!==null&&Number.isSafeInteger(second.profitCents-first.profitCents)?second.profitCents-first.profitCents:null;
 const result={...blank,unitGrowthPct:growth,profitDeltaCents:delta,comparable:true};
 if(first.orders===null||second.orders===null||first.orders<p.minOrders||second.orders<p.minOrders||growth===null)return {...result,status:'INSUFFICIENT_SAMPLE'};
 if(delta===null||first.marginPct===null||second.marginPct===null||second.netRevenueCents===null||second.profitCents===null)return {...result,status:'PROFIT_NOT_RECONCILED'};
 if(second.profitCents<0)return {...result,status:'OBSERVED_LOSS'};
 if(growth>=p.minGrowthPct&&delta>=0&&second.profitCents>0&&BigInt(second.profitCents)*10000n>=BigInt(second.netRevenueCents)*BigInt(p.minMarginBps))return {...result,status:'GROWTH_AND_MARGIN_SIGNAL'};
 if(growth<0||delta<0)return {...result,status:'REVIEW_DECLINE'};
 return {...result,status:'BELOW_THRESHOLDS'};
}
const median=(a:number[])=>{const v=[...a].sort((x,y)=>x-y),i=Math.floor(v.length/2);return v.length%2?v[i]!:(v[i-1]!+v[i]!)/2;};
export function launchCohorts(rows:Array<{launch:LaunchIntelInput;first:LaunchOutcome|null;second:LaunchOutcome|null;comparable:boolean}>,p:LaunchIntelPolicy){
 const groups=new Map<string,{month:string;signature:string;firstUnits:number[];secondUnits:number[];secondMargins:number[];secondProfits:number[]}>();
 for(const r of rows){
  if(!r.comparable||!r.first||!r.second||r.first.orders===null||r.second.orders===null||r.first.orders<p.minOrders||r.second.orders<p.minOrders||r.first.units===null||r.second.units===null||r.first.marginPct===null||r.second.marginPct===null||r.second.profitCents===null)continue;
  const month=r.launch.date.slice(0,7),signature=r.first.signature,k=JSON.stringify([month,signature]),g=groups.get(k)??{month,signature,firstUnits:[],secondUnits:[],secondMargins:[],secondProfits:[]};
  g.firstUnits.push(r.first.units);g.secondUnits.push(r.second.units);g.secondMargins.push(r.second.marginPct);g.secondProfits.push(r.second.profitCents);groups.set(k,g);
 }
 return [...groups.values()].map(g=>({month:g.month,signature:g.signature,listingCount:g.firstUnits.length,windowDays:p.windowDays,status:g.firstUnits.length>=p.minCohortListings?'AVAILABLE':'INSUFFICIENT_COHORT',medianFirstUnits:g.firstUnits.length>=p.minCohortListings?median(g.firstUnits):null,medianSecondUnits:g.firstUnits.length>=p.minCohortListings?median(g.secondUnits):null,medianSecondMarginPct:g.firstUnits.length>=p.minCohortListings?median(g.secondMargins):null,medianSecondProfitCents:g.firstUnits.length>=p.minCohortListings?median(g.secondProfits):null})).sort((a,b)=>b.month.localeCompare(a.month)||a.signature.localeCompare(b.signature));
}
export function launchIntelReport(db:LocalDatabase,accountId:string,cfg:ReturnType<typeof readLaunchIntel>,now=new Date()){
 const p=cfg.policy;if(!p.enabled)return {status:'DISABLED',rows:[],cohorts:[],totalListings:cfg.launches.length,remoteWritesEnabled:false};
 const today=now.toISOString().slice(0,10),prepared=cfg.launches.map(r=>({...r,windows:launchIntelWindows(r.launch,p)}));
 const ids=[...new Set(prepared.map(r=>r.launch.listingId))],marks=ids.map(()=>'?').join(','),wanted=new Set(prepared.flatMap(r=>r.windows.filter(w=>w.to<today).map(w=>key(r.launch.listingId,w))));
 const starts=prepared.map(r=>r.windows[0].from).sort(),ends=prepared.flatMap(r=>r.windows.filter(w=>w.to<today).map(w=>w.to)).sort();
 const raw=ids.length&&ends.length?db.rows<Data>(`SELECT s.* FROM listing_snapshots s JOIN listings l ON l.id=s.listing_id AND l.account_id=s.account_id WHERE s.account_id=? AND s.source_class='A_PRIMARY_UI' AND s.listing_id IN (${marks}) AND s.captured_at>? AND s.captured_at<=? ORDER BY s.captured_at DESC,s.id DESC LIMIT 50001`,accountId,...ids,starts[0]+'T23:59:59.999Z',now.toISOString()):[];
 if(raw.length>50000)throw Error('mais de 50000 capturas; reduza o escopo');
 const finance=ids.length&&ends.length?db.rows<Data>(`SELECT * FROM realized_profit_snapshots WHERE account_id=? AND listing_id IN (${marks}) AND period_start<=? AND period_end>=? LIMIT 50001`,accountId,...ids,ends[ends.length-1]+'T23:59:59.999Z',starts[0]+'T00:00:00.000Z'):[];
 if(finance.length>50000)throw Error('mais de 50000 registros financeiros; reduza o escopo');
 const obs=indexStrategyObservations(raw,wanted),finByListing=new Map<string,Data[]>();
 for(const f of finance){const k=String(f.listing_id),g=finByListing.get(k)??[];g.push(f);finByListing.set(k,g);}
 const rows=prepared.map(r=>{
  const one=(w:{from:string;to:string})=>{
   if(w.to>=today)return null;
   const start=w.from+'T00:00:00.000Z',end=w.to+'T23:59:59.999Z',listingId=r.launch.listingId;
   const records=(finByListing.get(listingId)??[]).filter(f=>String(f.period_start)<=end&&String(f.period_end)>=start);
   return outcome(obs.get(key(listingId,w)),records,{accountId,listingId,start,end});
  };
  const first=one(r.windows[0]),second=one(r.windows[1]);
  return {...r,ageDays:Math.max(0,(Date.parse(today)-Date.parse(r.launch.date))/day),first,second,...classifyLaunchIntel(first,second,p,[r.windows[0].to<today,r.windows[1].to<today])};
 }).sort((a,b)=>b.launch.date.localeCompare(a.launch.date)||a.id.localeCompare(b.id));
 return {status:'AVAILABLE',rows,cohorts:launchCohorts(rows,p),totalListings:rows.length,remoteWritesEnabled:false};
}
