import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {selectWindows} from './ads-intelligence';
import {reconciledPriceProfit} from './pricing-analytics';
import {readBuyBox,buyBoxReport} from './buy-box';
const day=86400000;
export const strengthMetrics=['conversion','margin','orderGrowth','returnBurden','buyBox'] as const;
export type StrengthMetric=typeof strengthMetrics[number];
const rule=z.object({weightBps:z.number().int().min(0).max(10000),poor:z.number().finite().min(-1000).max(10000),good:z.number().finite().min(-1000).max(10000)}).strict();
export const strengthPolicySchema=z.object({enabled:z.boolean(),days:z.number().int().min(7).max(90),maxListings:z.number().int().min(1).max(5000),minOrders:z.number().int().min(1).max(1000000000),minVisits:z.number().int().min(1).max(1000000000),minCoverageBps:z.number().int().min(1).max(10000),rules:z.object({conversion:rule,margin:rule,orderGrowth:rule,returnBurden:rule,buyBox:rule}).strict()}).strict().superRefine((p,c)=>{
 if(strengthMetrics.reduce((a,k)=>a+p.rules[k].weightBps,0)!==10000)c.addIssue({code:'custom',message:'pesos devem somar 10000 pontos-base'});
 for(const k of strengthMetrics){
  const r=p.rules[k];
  if(k==='returnBurden'?r.good>=r.poor:r.good<=r.poor)c.addIssue({code:'custom',message:'limites de normalização inválidos: '+k});
  if((k==='conversion'||k==='buyBox')&&(r.poor<0||r.good>100)||k==='margin'&&(r.good>100)||k==='orderGrowth'&&r.poor< -100||k==='returnBurden'&&r.good<0)c.addIssue({code:'custom',message:'limites fora do domínio: '+k});
 }
});
export type StrengthPolicy=z.infer<typeof strengthPolicySchema>;
export const defaultStrength=():StrengthPolicy=>({enabled:false,days:30,maxListings:500,minOrders:10,minVisits:100,minCoverageBps:10000,rules:{conversion:{weightBps:3000,poor:0,good:5},margin:{weightBps:3000,poor:0,good:20},orderGrowth:{weightBps:2500,poor:-20,good:30},returnBurden:{weightBps:1500,poor:10,good:0},buyBox:{weightBps:0,poor:0,good:80}}});
export const strengthKey=(accountId:string)=>'lord_control:commercial_strength:'+JSON.stringify(accountId);
export function readStrength(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',strengthKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:strengthPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultStrength()};
}
export function strengthWindows(end:string,p:StrengthPolicy,now=new Date()){
 const t=Date.parse(end+'T00:00:00Z');
 if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==end||end>now.toISOString().slice(0,10))throw Error('fim UTC inválido ou futuro');
 const d=(n:number)=>new Date(t-n*day).toISOString().slice(0,10);
 return {previousStart:d(2*p.days),previousTo:d(p.days+1),currentStart:d(p.days),currentTo:d(1),end};
}
type Value={value:number|null;reason:string|null;evidenceIds:string[]};
export type StrengthValues=Record<StrengthMetric,Value>;
export function calculateStrength(values:StrengthValues,p:StrengthPolicy){
 const components=strengthMetrics.map(k=>{
  const r=p.rules[k],v=values[k],available=v.value!==null&&Number.isFinite(v.value),included=r.weightBps>0&&available;
  const normalized=included?Math.max(0,Math.min(100,100*(v.value!-r.poor)/(r.good-r.poor))):null;
  return {metric:k,...v,...r,included,normalized,weightedPoints:normalized===null?null:normalized*r.weightBps/10000};
 });
 const covered=components.reduce((a,c)=>a+(c.included?c.weightBps:0),0);
 const subtotal=components.reduce((a,c)=>a+(c.weightedPoints??0),0);
 const score=p.enabled&&covered>=p.minCoverageBps?subtotal*10000/covered:null;
 return {score,coveragePct:covered/100,coverageBps:covered,status:!p.enabled?'DISABLED':score===null?'INSUFFICIENT_EVIDENCE':covered===10000?'FULL_COVERAGE':'PARTIAL_COVERAGE',components,comparisonKey:components.filter(c=>c.included).map(c=>c.metric).join('|'),causalProof:false};
}
type Data=Record<string,unknown>;
const count=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null;
const val=(value:number|null,reason:string,evidenceIds:string[]=[]):Value=>({value,reason:value===null?reason:null,evidenceIds});
export function strengthReport(db:LocalDatabase,accountId:string,p:StrengthPolicy,end:string,now=new Date(),listingId?:string){
 const w=strengthWindows(end,p,now);
 if(!p.enabled)return {windows:w,rows:[],totalListings:0,availableListings:0,truncated:false,remoteWritesEnabled:false};
 const listings=db.rows<{id:string;title:string;external_id:string;marketplace:string}>('SELECT id,title,external_id,marketplace FROM listings WHERE account_id=? AND (? IS NULL OR id=?) ORDER BY id LIMIT 10001',accountId,listingId??null,listingId??null);
 if(listings.length>10000)throw Error('mais de 10000 anúncios; reduza o escopo');
 const raw=db.rows<Data>(`SELECT s.*,l.title,l.external_id FROM listing_snapshots s JOIN listings l ON l.id=s.listing_id AND l.account_id=s.account_id WHERE s.account_id=? AND s.source_class='A_PRIMARY_UI' AND s.captured_at>? AND s.captured_at<=? AND (? IS NULL OR s.listing_id=?) ORDER BY s.captured_at DESC,s.id DESC LIMIT 50001`,accountId,w.previousTo+'T23:59:59.999Z',now.toISOString(),listingId??null,listingId??null);
 if(raw.length>50000)throw Error('mais de 50000 capturas; reduza o escopo');
 const {current,previous}=selectWindows(raw,{from:w.currentStart,to:w.currentTo},{from:w.previousStart,to:w.previousTo},'listing');
 const start=w.currentStart+'T00:00:00.000Z',finish=w.currentTo+'T23:59:59.999Z';
 const fin=p.rules.margin.weightBps?db.rows<Data>('SELECT * FROM realized_profit_snapshots WHERE account_id=? AND period_start<=? AND period_end>=? AND (? IS NULL OR listing_id=?) LIMIT 50001',accountId,finish,start,listingId??null,listingId??null):[];
 if(fin.length>50000)throw Error('mais de 50000 registros financeiros; reduza o escopo');
 const byListing=new Map<string,Data[]>();for(const f of fin){const k=String(f.listing_id),g=byListing.get(k)??[];g.push(f);byListing.set(k,g);}
 const buy= p.rules.buyBox.weightBps?readBuyBox(db,accountId):null;
 const box=buy?.policy.enabled&&buy.policy.days===p.days?buyBoxReport(buy,end,now).rows:[];
 const boxByListing=new Map<string,typeof box>();for(const r of box){const g=boxByListing.get(r.listingId)??[];g.push(r);boxByListing.set(r.listingId,g);}
 const rows=listings.map(l=>{
  const c=current.get(l.id),b=previous.get(l.id),orders=count(c?.metrics.orders),visits=count(c?.metrics.visits),prior=count(b?.metrics.orders),returns=count(c?.metrics.returnsCount);
  const sample=orders!==null&&orders>=p.minOrders,obsIds=c?[c.id]:[],pairIds=c&&b?[c.id,b.id]:obsIds;
  const profit=c&&p.rules.margin.weightBps?reconciledPriceProfit(byListing.get(l.id)??[],c.metrics,{accountId,listingId:l.id,start,end:finish}):null;
  const net=typeof c?.metrics.netRevenue==='number'&&Number.isFinite(c.metrics.netRevenue)&&c.metrics.netRevenue>0?Math.round(c.metrics.netRevenue*100):null;
  const matching=(boxByListing.get(l.id)??[]).filter(r=>r.ownExternalId===l.external_id&&r.marketplace===l.marketplace);
  const boxRow=matching.length===1?matching[0]:undefined;
  const values:StrengthValues={
   conversion:val(sample&&visits!==null&&visits>=p.minVisits&&orders!<=visits?orders!/visits*100:null,'MINIMUM_SAMPLE_OR_CONVERSION_INVALID',obsIds),
   margin:val(sample&&profit&&net!==null&&net>0?profit.profitCents/net*100:null,'PROFIT_NOT_RECONCILED_OR_SAMPLE',profit?[...obsIds,profit.recordId]:obsIds),
   orderGrowth:val(sample&&prior!==null&&prior>=p.minOrders&&c?.signature===b?.signature?(orders!-prior)/prior*100:null,'MISSING_OR_INCOMPATIBLE_WINDOWS',pairIds),
   returnBurden:val(sample&&returns!==null?returns/orders!*100:null,'MISSING_RETURNS_OR_ORDER_SAMPLE',obsIds),
   buyBox:val(boxRow?.current.ownSharePct??null,'BUY_BOX_DISABLED_WINDOW_MISMATCH_OR_AMBIGUOUS_CONTEXT',boxRow?.current.evidenceIds??[])
  };
  return {listingId:l.id,title:l.title,externalId:l.external_id,marketplace:l.marketplace,filterSignature:c?.signature??null,buyBoxContext:boxRow?{scope:boxRow.scope,method:boxRow.method}:null,...calculateStrength(values,p)};
 }).sort((a,b)=>a.listingId.localeCompare(b.listingId));
 return {windows:w,rows:rows.slice(0,p.maxListings),totalListings:rows.length,availableListings:Math.min(rows.length,p.maxListings),truncated:rows.length>p.maxListings,remoteWritesEnabled:false};
}
