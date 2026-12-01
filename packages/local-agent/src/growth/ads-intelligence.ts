import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {reconciledPriceProfit} from './pricing-analytics';
export const adsFeatures=['budget','saturation','hours','dependency','scale'] as const;
const money=z.number().int().min(0).max(100000000000);
export const adsPolicySchema=z.object({
 enabled:z.boolean(),features:z.array(z.enum(adsFeatures)).max(5).refine(v=>new Set(v).size===v.length),
 days:z.number().int().min(7).max(90),maxItems:z.number().int().min(1).max(1000),
 minSpendCents:money,minClicks:z.number().int().min(1).max(1000000000),minImpressions:z.number().int().min(1).max(1000000000),
 targetRoas:z.number().finite().min(0.1).max(100),ctrDeclinePct:z.number().finite().min(0.1).max(100),
 cpcIncreasePct:z.number().finite().min(0.1).max(1000),dependencyPct:z.number().finite().min(1).max(100),
 minCoverageDays:z.number().finite().min(1).max(365),maxStockAgeDays:z.number().int().min(1).max(30),
 maxTestIncreasePct:z.number().finite().min(0).max(100),maxTestDailyIncreaseCents:money,
 minHourlyOrders:z.number().int().min(1).max(1000000000),
}).strict();
export type AdsPolicy=z.infer<typeof adsPolicySchema>;
export const defaultAdsPolicy=():AdsPolicy=>({enabled:false,features:[...adsFeatures],days:30,maxItems:500,minSpendCents:1000,minClicks:30,minImpressions:1000,targetRoas:3,ctrDeclinePct:20,cpcIncreasePct:20,dependencyPct:60,minCoverageDays:14,maxStockAgeDays:7,maxTestIncreasePct:10,maxTestDailyIncreaseCents:2000,minHourlyOrders:5});
export const adsPolicyKey=(accountId:string)=>'lord_control:ads_intelligence:'+JSON.stringify(accountId);
export function readAdsPolicy(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',adsPolicyKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:adsPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultAdsPolicy()};
}
const hourSchema=z.object({hourUtc:z.number().int().min(0).max(23),spendCents:money,attributedRevenueCents:money,netAttributedRevenueCents:money,otherCostsCents:money,orders:z.number().int().min(0).max(1000000000)}).strict().refine(x=>x.netAttributedRevenueCents<=x.attributedRevenueCents,'receita líquida maior que bruta');
export const hourlyBucketsSchema=z.array(hourSchema).min(1).max(24).refine(v=>new Set(v.map(x=>x.hourUtc)).size===v.length,'hora duplicada');
export type HourlyBuckets=z.infer<typeof hourlyBucketsSchema>;
export function hourlyStudy(buckets:HourlyBuckets,p:AdsPolicy){
 return buckets.map(x=>{const profit=x.netAttributedRevenueCents-x.spendCents-x.otherCostsCents;
  return {...x,profitCents:profit,roas:x.spendCents>0?x.attributedRevenueCents/x.spendCents:null,status:x.orders<p.minHourlyOrders||x.spendCents<p.minSpendCents?'INSUFFICIENT_SAMPLE':profit>0?'POSITIVE_REPORTED_PROFIT':profit<0?'NEGATIVE_REPORTED_PROFIT':'BREAK_EVEN'};
 }).sort((a,b)=>b.profitCents-a.profitCents||a.hourUtc-b.hourUtc);
}
type Data=Record<string,unknown>;
const parse=(raw:unknown):Data=>{try{const x:unknown=JSON.parse(String(raw));return x&&typeof x==='object'&&!Array.isArray(x)?x as Data:{}}catch{return {}}};
const num=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
const integer=(v:unknown):number|null=>Number.isSafeInteger(v)&&Number(v)>=0?Number(v):null;
const cents=(v:unknown)=>{const n=num(v);return n===null?null:integer(Math.round(n*100));};
type Window={from:string;to:string};
const endDay=(date:string)=>date+'T23:59:59.999Z';
const startDay=(date:string)=>date+'T00:00:00.000Z';
function signature(context:Data,evidence:Data,w:Window){
 if(context.coverageWarnings||evidence.coverageWarnings||typeof context.filtersAndPeriod!=='string')return null;
 const entries=context.filtersAndPeriod.split('|').map(s=>s.split('='));
 if(entries.some(e=>e.length!==2)||new Set(entries.map(x=>x[0])).size!==entries.length)return null;
 const from=entries.filter(x=>/^(start_date|date_from|data inicial|start date)$/.test(x[0]??'')),to=entries.filter(x=>/^(end_date|date_to|data final|end date)$/.test(x[0]??''));
 if(from.length!==1||to.length!==1||from[0]?.[1]!==w.from||to[0]?.[1]!==w.to)return null;
 return JSON.stringify(entries.filter(x=>!/^(start_date|date_from|data inicial|start date|end_date|date_to|data final|end date)$/.test(x[0]??'')).sort((a,b)=>(a[0]??'').localeCompare(b[0]??'')));
}
export type Observation={id:string;key:string;label:string;capturedAt:string;signature:string;metrics:Data;raw:Data};
export function selectWindows(rows:Data[],a:Window,b:Window,kind:'campaign'|'listing'){
 const current=new Map<string,Observation>(),previous=new Map<string,Observation>();
 for(const row of rows){
  if(row.source_class!=='A_PRIMARY_UI')continue;
  const e=parse(row.evidence_json),context=kind==='campaign'?parse(row.context_json):e;
  for(const [map,w] of [[current,a],[previous,b]] as const){
   if(String(row.captured_at)<=endDay(w.to))continue;
   const sig=signature(context,e,w);if(sig===null)continue;
   const key=kind==='campaign'?JSON.stringify([row.external_id,row.parent_external_id]):String(row.listing_id);
   if(!map.has(key))map.set(key,{id:String(row.id),key,label:String(row.label??row.title??row.external_id??key),capturedAt:String(row.captured_at),signature:sig,metrics:parse(row.metrics_json),raw:row});
  }
 }
 return {current,previous};
}
const campaignCosts=['productCostCents','packagingCents','shippingCents','marketplaceFeesCents','taxesCents','refundsCents','returnLogisticsCents','cancellationLossCents','otherCostsCents'];
function campaignProfit(o:Observation){
 const r=o.raw,spend=cents(o.metrics.adSpend),gross=cents(o.metrics.adAttributedRevenue),net=integer(r.net_attributed_revenue_cents),costs=parse(r.costs_json);
 if(spend===null||gross===null||net===null||net>gross||campaignCosts.some(k=>integer(costs[k])===null))return null;
 const result=net-spend-campaignCosts.reduce((s,k)=>s+Number(costs[k]),0);
 return Number.isSafeInteger(result)?result:null;
}
export function campaignSignals(a:Observation,b:Observation|undefined,p:AdsPolicy){
 const spend=cents(a.metrics.adSpend),revenue=cents(a.metrics.adAttributedRevenue),clicks=integer(a.metrics.adClicks),impressions=integer(a.metrics.paidImpressions);
 const roas=spend!==null&&spend>0&&revenue!==null?revenue/spend:null,profit=campaignProfit(a);
 const sufficient=spend!==null&&spend>0&&spend>=p.minSpendCents&&clicks!==null&&clicks>=p.minClicks;
 const comparable=!!b&&a.signature===b.signature;
 const oldSpend=b?cents(b.metrics.adSpend):null,oldRevenue=b?cents(b.metrics.adAttributedRevenue):null,oldClicks=b?integer(b.metrics.adClicks):null,oldImpressions=b?integer(b.metrics.paidImpressions):null;
 const oldProfit=b?campaignProfit(b):null,oldRoas=oldSpend!==null&&oldSpend>0&&oldRevenue!==null?oldRevenue/oldSpend:null;
 const oldEnough=oldSpend!==null&&oldSpend>=p.minSpendCents&&oldClicks!==null&&oldClicks>=p.minClicks;
 const budgetStatus=!p.features.includes('budget')?'DISABLED':!sufficient||roas===null?'INSUFFICIENT_EVIDENCE':profit!==null&&profit<0?'REVIEW_REDUCTION':profit===null?'PROFIT_NOT_RECONCILED':comparable&&oldEnough&&oldProfit!==null&&oldProfit>0&&oldRoas!==null&&oldRoas>=p.targetRoas&&profit>0&&roas>=p.targetRoas?'REVIEW_TEST_INCREASE':'HOLD_REVIEW';
 const testIncrease=budgetStatus==='REVIEW_TEST_INCREASE'?Math.min(p.maxTestDailyIncreaseCents,Math.floor(spend!/p.days*p.maxTestIncreasePct/100)):null;
 const ctr=impressions!==null&&impressions>0&&clicks!==null&&clicks<=impressions?clicks/impressions:null,oldCtr=oldImpressions!==null&&oldImpressions>0&&oldClicks!==null&&oldClicks<=oldImpressions?oldClicks/oldImpressions:null;
 const cpc=clicks!==null&&clicks>0&&spend!==null?spend/clicks:null,oldCpc=oldClicks!==null&&oldClicks>0&&oldSpend!==null?oldSpend/oldClicks:null;
 const ctrChange=comparable&&ctr!==null&&oldCtr!==null&&oldCtr>0?(ctr-oldCtr)/oldCtr*100:null,cpcChange=comparable&&cpc!==null&&oldCpc!==null&&oldCpc>0?(cpc-oldCpc)/oldCpc*100:null;
 const saturationStatus=!p.features.includes('saturation')?'DISABLED':!comparable||!sufficient||!oldEnough||impressions===null||oldImpressions===null||impressions<p.minImpressions||oldImpressions<p.minImpressions||ctrChange===null||cpcChange===null?'INSUFFICIENT_EVIDENCE':ctrChange<=-p.ctrDeclinePct&&cpcChange>=p.cpcIncreasePct?'SATURATION_SIGNAL':'BELOW_THRESHOLD';
 return {key:a.key,label:a.label,currentId:a.id,previousId:b?.id??null,comparable,spendCents:spend,roas,profitCents:profit,budgetStatus,testDailySpendIncreaseCents:testIncrease,ctrChangePct:ctrChange,cpcChangePct:cpcChange,saturationStatus,causalProof:false};
}
export function listingAdSignals(a:Observation,p:AdsPolicy,profit:ReturnType<typeof reconciledPriceProfit>,now:Date){
 const spend=cents(a.metrics.adSpend),revenue=cents(a.metrics.adAttributedRevenue),gmv=cents(a.metrics.gmv),orders=integer(a.metrics.adAttributedOrders),stock=integer(a.metrics.stockAvailable),units=integer(a.metrics.units);
 const dependence=gmv!==null&&gmv>0&&revenue!==null&&revenue<=gmv?revenue/gmv*100:null;
 const dependencyStatus=!p.features.includes('dependency')?'DISABLED':dependence===null?'INSUFFICIENT_EVIDENCE':dependence>=p.dependencyPct?'HIGH_ATTRIBUTED_SHARE':'BELOW_THRESHOLD';
 const roas=spend!==null&&spend>0&&revenue!==null?revenue/spend:null;
 const fresh=Date.parse(a.capturedAt)<=now.getTime()&&now.getTime()-Date.parse(a.capturedAt)<=p.maxStockAgeDays*86400000;
 const coverage=fresh&&stock!==null&&units!==null&&units>0?stock/(units/p.days):null;
 const eligible=dependence!==null&&profit!==null&&profit.profitCents>0&&spend!==null&&spend>0&&spend>=p.minSpendCents&&roas!==null&&roas>=p.targetRoas&&orders!==null&&orders>0&&coverage!==null&&coverage>=p.minCoverageDays;
 const scaleStatus=!p.features.includes('scale')?'DISABLED':eligible?'REVIEW_TEST_INCREASE':profit===null||coverage===null||roas===null||orders===null||dependence===null?'INSUFFICIENT_EVIDENCE':'BLOCKED_BY_THRESHOLDS';
 return {listingId:a.key,label:a.label,evidenceId:a.id,dependencePct:dependence,dependencyStatus,roas,profitCents:profit?.profitCents??null,stock,coverageDays:coverage,scaleStatus,testDailySpendIncreaseCents:scaleStatus==='REVIEW_TEST_INCREASE'?Math.min(p.maxTestDailyIncreaseCents,Math.floor(spend!/p.days*p.maxTestIncreasePct/100)):null,causalProof:false};
}
export function adsIntelligence(db:LocalDatabase,accountId:string,p:AdsPolicy,a:Window,b:Window,now=new Date()){
 const to=now.toISOString(),from=endDay(b.to);
 const empty={campaigns:[],listings:[],totalCampaigns:0,totalListings:0,truncated:false,remoteWritesEnabled:false};
 if(!p.enabled)return empty;
 let campaigns:ReturnType<typeof campaignSignals>[]=[],listings:ReturnType<typeof listingAdSignals>[]=[];
 if(p.features.some(f=>f==='budget'||f==='saturation')){
  const raw=db.rows<Data>(`SELECT s.*,c.net_attributed_revenue_cents,c.costs_json FROM capture_detail_snapshots s LEFT JOIN campaign_profit_observations c ON c.snapshot_id=s.id AND c.account_id=s.account_id WHERE s.account_id=? AND s.kind='AD_CAMPAIGN' AND s.source_class='A_PRIMARY_UI' AND s.captured_at>? AND s.captured_at<=? ORDER BY s.captured_at DESC,s.id DESC LIMIT 20001`,accountId,from,to);
  if(raw.length>20000)throw Error('mais de 20000 capturas de campanhas; restrinja a janela ou a coleta');
  const {current,previous}=selectWindows(raw,a,b,'campaign');
  campaigns=[...current.values()].map(o=>campaignSignals(o,previous.get(o.key),p));
 }
 if(p.features.some(f=>f==='dependency'||f==='scale')){
  const raw=db.rows<Data>(`SELECT s.*,l.title,l.external_id FROM listing_snapshots s JOIN listings l ON l.id=s.listing_id AND l.account_id=s.account_id WHERE s.account_id=? AND s.source_class='A_PRIMARY_UI' AND s.captured_at>? AND s.captured_at<=? ORDER BY s.captured_at DESC,s.id DESC LIMIT 20001`,accountId,endDay(a.to),to);
  if(raw.length>20000)throw Error('mais de 20000 capturas de anúncios; restrinja a janela ou a coleta');
  const {current}=selectWindows(raw,a,b,'listing');
  const finance=new Map<string,Data[]>();
  if(p.features.includes('scale'))for(const row of db.rows<Data>('SELECT * FROM realized_profit_snapshots WHERE account_id=? AND period_start<=? AND period_end>=?',accountId,endDay(a.to),startDay(a.from))){const k=String(row.listing_id),g=finance.get(k)??[];g.push(row);finance.set(k,g);}
  listings=[...current.values()].map(o=>listingAdSignals(o,p,reconciledPriceProfit(finance.get(o.key)??[],o.metrics,{accountId,listingId:o.key,start:startDay(a.from),end:endDay(a.to)}),now));
 }
 return {campaigns:campaigns.slice(0,p.maxItems),listings:listings.slice(0,p.maxItems),totalCampaigns:campaigns.length,totalListings:listings.length,truncated:campaigns.length>p.maxItems||listings.length>p.maxItems,remoteWritesEnabled:false};
}
