import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
export const pricingFeatures=['elasticity','competitivePrice','priceWar','discountWaste'] as const;
export const pricingPolicySchema=z.object({
 enabled:z.boolean(),features:z.array(z.enum(pricingFeatures)).max(4).refine(a=>new Set(a).size===a.length),
 days:z.number().int().min(7).max(90),maxListings:z.number().int().min(1).max(5000),
 minUnits:z.number().int().min(1).max(1000000),minVisits:z.number().int().min(1).max(1000000000),
 minUnitPriceChangePct:z.number().finite().min(0.1).max(100),
 maxCompetitorAgeDays:z.number().int().min(1).max(90),minRivals:z.number().int().min(2).max(100),
 rivalDropPct:z.number().finite().min(0.1).max(100),minPriceGapPct:z.number().finite().min(0).max(1000),
}).strict();
export type PricingPolicy=z.infer<typeof pricingPolicySchema>;
export const defaultPricing=():PricingPolicy=>({enabled:false,features:[...pricingFeatures],days:30,maxListings:500,minUnits:10,minVisits:100,minUnitPriceChangePct:5,maxCompetitorAgeDays:7,minRivals:2,rivalDropPct:5,minPriceGapPct:5});
export const pricingKey=(accountId:string)=>'lord_control:pricing:'+JSON.stringify(accountId);
export function readPricing(db:LocalDatabase,accountId:string){
 const row=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',pricingKey(accountId));
 return row?z.object({revision:z.string().uuid(),policy:pricingPolicySchema}).strict().parse(JSON.parse(row.value_json)):{revision:null,policy:defaultPricing()};
}
type Metrics=Record<string,unknown>;
const amount=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
const units=(v:unknown):number|null=>Number.isSafeInteger(v)&&Number(v)>=0?Number(v):null;
const pct=(a:number,b:number)=>b>0?(a-b)/b*100:null;
const costs=['product_cost_cents','packaging_cents','shipping_cents','marketplace_fees_cents','taxes_cents','ad_spend_cents','refunds_cents','return_logistics_cents','cancellation_loss_cents','other_costs_cents'];
export function reconciledPriceProfit(records:Metrics[],metrics:Metrics,scope:{accountId:string;listingId:string;start:string;end:string}){
 if(records.length!==1)return null;
 const r=records[0]!,net=units(r.net_revenue_cents),observed=amount(metrics.netRevenue),gmv=amount(metrics.gmv);
 if(r.account_id!==scope.accountId||r.listing_id!==scope.listingId||r.period_start!==scope.start||r.period_end!==scope.end||!['A_PRIMARY_UI','B_PLATFORM_EXPORT','F_USER_INPUT'].includes(String(r.source_class))||net===null||observed===null||gmv===null||net!==Math.round(observed*100)||net>Math.round(gmv*100)||costs.some(k=>units(r[k])===null))return null;
 try{if(JSON.parse(String(r.evidence_json)).costFieldsConfirmed!==true)return null;}catch{return null;}
 const total=costs.reduce((s,k)=>s+Number(r[k]),0);
 return Number.isSafeInteger(total)&&Number.isSafeInteger(net-total)?{profitCents:net-total,recordId:String(r.id),sourceClass:String(r.source_class)}:null;
}
export function observedPriceStudy(current:Metrics,previous:Metrics,comparable:boolean,p:PricingPolicy,currentProfit:ReturnType<typeof reconciledPriceProfit>,previousProfit:ReturnType<typeof reconciledPriceProfit>,discountEvidenceId:string|null){
 const base={classification:'INSUFFICIENT_EVIDENCE',currentUnitGmvCents:null as number|null,previousUnitGmvCents:null as number|null,unitGmvChangePct:null as number|null,unitsChangePct:null as number|null,arcElasticityProxy:null as number|null,discountStatus:p.features.includes('discountWaste')?'INSUFFICIENT_EVIDENCE':'DISABLED',profitDeltaCents:null as number|null,discountEvidenceId,causalProof:false};
 if(!p.enabled||!comparable)return base;
 const a=amount(current.gmv),b=amount(previous.gmv),u=units(current.units),v=units(previous.units),visA=units(current.visits),visB=units(previous.visits);
 if(a===null||b===null||a<=0||b<=0||u===null||v===null||u<p.minUnits||v<p.minUnits||visA===null||visB===null||visA<p.minVisits||visB<p.minVisits)return base;
 const ap=a/u,bp=b/v,priceChange=pct(ap,bp)!;
 const priceArc=(ap-bp)/((ap+bp)/2),unitsArc=(u-v)/((u+v)/2);
 const proxy=Math.abs(priceChange)>=p.minUnitPriceChangePct&&priceArc!==0?unitsArc/priceArc:null;
 const rawDelta=currentProfit&&previousProfit?currentProfit.profitCents-previousProfit.profitCents:null;
 const profitDelta=rawDelta!==null&&Number.isSafeInteger(rawDelta)?rawDelta:null;
 const discountStatus=!p.features.includes('discountWaste')?'DISABLED':!discountEvidenceId?'DISCOUNT_NOT_CONFIRMED':profitDelta===null?'PROFIT_NOT_RECONCILED':priceChange>-p.minUnitPriceChangePct?'NO_MATERIAL_UNIT_GMV_DROP':profitDelta<0?'LOWER_OBSERVED_PROFIT_DURING_DISCOUNT':'NO_LOWER_OBSERVED_PROFIT';
 return {...base,classification:proxy===null?'PRICE_CHANGE_BELOW_THRESHOLD':'OBSERVED_UNIT_GMV_ASSOCIATION',currentUnitGmvCents:Math.round(ap*100),previousUnitGmvCents:Math.round(bp*100),unitGmvChangePct:priceChange,unitsChangePct:pct(u,v),arcElasticityProxy:p.features.includes('elasticity')?proxy:null,discountStatus,profitDeltaCents:profitDelta};
}
type RivalRow={ownProductId:string;ownTitle:string;marketplace:string;relationId:string;candidateId:string;rivalTitle:string;ownPrice:number|null;ownShipping:number|null;ownUpdatedAt:string;pointId:string|null;capturedAt:string|null;rivalPrice:number|null;rivalShipping:number|null;sourceClass:string|null;priorId:string|null;priorPrice:number|null;priorAt:string|null;priorSource:string|null};
export function competitivePriceStudy(db:LocalDatabase,accountId:string,p:PricingPolicy,now=new Date()){
 const empty={comparisons:[] as Array<Record<string,unknown>>,parallelDeclines:[] as Array<Record<string,unknown>>,truncated:false};
 if(!p.enabled||!p.features.some(f=>f==='competitivePrice'||f==='priceWar'))return empty;
 const to=now.toISOString(),from=new Date(now.getTime()-p.days*86400000).toISOString(),fresh=new Date(now.getTime()-p.maxCompetitorAgeDays*86400000).toISOString(),priorFrom=new Date(now.getTime()-2*p.days*86400000).toISOString();
 const rows=db.rows<RivalRow>(`
 SELECT o.id ownProductId,o.title ownTitle,c.marketplace,r.id relationId,c.id candidateId,c.title rivalTitle,o.price_cents ownPrice,o.shipping_cents ownShipping,o.updated_at ownUpdatedAt,
 a.id pointId,a.captured_at capturedAt,a.price_cents rivalPrice,a.shipping_cents rivalShipping,a.source_class sourceClass,
 b.id priorId,b.price_cents priorPrice,b.captured_at priorAt,b.source_class priorSource
 FROM competitor_relations r JOIN own_products o ON o.id=r.own_product_id
 JOIN competitor_candidates c ON c.id=r.candidate_id AND c.own_product_id=o.id AND c.marketplace=o.marketplace
 LEFT JOIN competitor_monitoring_points a ON a.id=(SELECT id FROM competitor_monitoring_points WHERE relation_id=r.id AND captured_at>=? AND captured_at>=? AND captured_at<=? ORDER BY captured_at DESC,rowid DESC LIMIT 1)
 LEFT JOIN competitor_monitoring_points b ON b.id=(SELECT id FROM competitor_monitoring_points WHERE relation_id=r.id AND captured_at>=? AND captured_at<? ORDER BY captured_at DESC,rowid DESC LIMIT 1)
 WHERE o.account_id=? AND r.status='APROVADO' ORDER BY o.id,c.id LIMIT 5001`,from,fresh,to,priorFrom,from,accountId);
 if(rows.length>5000)return {...empty,truncated:true};
 const valid=(x:unknown)=>units(x);
 const sources=['A_PRIMARY_UI','B_PLATFORM_EXPORT'];
 const comparisons:Array<Record<string,unknown>>=[],groups=new Map<string,{ownProductId:string;ownTitle:string;marketplace:string;eligible:number;declines:Array<{candidateId:string;dropPct:number;pointId:string|null;priorId:string|null}>;seen:Set<string>}>();
 for(const r of rows){
  const own=valid(r.ownPrice),rival=valid(r.rivalPrice),os=valid(r.ownShipping),rs=valid(r.rivalShipping),prior=valid(r.priorPrice);
  const currentValid=r.pointId&&sources.includes(r.sourceClass??'')&&rival!==null&&rival>0;
  const ownValid=own!==null&&own>0&&r.ownUpdatedAt>=fresh&&r.ownUpdatedAt<=to;
  const ownTotal=ownValid&&os!==null?own+os:null,rivalTotal=currentValid&&rs!==null?rival!+rs:null;
  const gap=ownTotal!==null&&rivalTotal!==null?pct(ownTotal,rivalTotal):null;
  if(p.features.includes('competitivePrice'))comparisons.push({...r,ownTotalCents:ownTotal,rivalTotalCents:rivalTotal,gapPct:gap,status:gap===null?'INSUFFICIENT_EVIDENCE':gap<0&&gap<=-p.minPriceGapPct?'LOWER_DECLARED_TOTAL':gap>0&&gap>=p.minPriceGapPct?'HIGHER_DECLARED_TOTAL':'SIMILAR_DECLARED_TOTAL',ownPriceSource:'LOCAL_PRODUCT_RECORD_NOT_PRICE_TIMESTAMP',causalProof:false});
  if(!p.features.includes('priceWar')||!currentValid||!r.priorId||!sources.includes(r.priorSource??'')||r.priorSource!==r.sourceClass||prior===null||prior<=0)continue;
  const key=r.ownProductId+'|'+r.marketplace,g=groups.get(key)??{ownProductId:r.ownProductId,ownTitle:r.ownTitle,marketplace:r.marketplace,eligible:0,declines:[],seen:new Set<string>()};
  if(g.seen.has(r.candidateId))continue;
  g.seen.add(r.candidateId);g.eligible++;
  const drop=(prior-rival!)/prior*100;
  if(drop>=p.rivalDropPct)g.declines.push({candidateId:r.candidateId,dropPct:drop,pointId:r.pointId,priorId:r.priorId});
  groups.set(key,g);
 }
 const parallelDeclines=[...groups.values()].map(({seen,...g})=>({...g,status:g.declines.length>=p.minRivals?'PARALLEL_PRICE_DECLINES':g.eligible<p.minRivals?'INSUFFICIENT_EVIDENCE':'BELOW_THRESHOLD',causalProof:false}));
 return {comparisons,parallelDeclines,truncated:false};
}
