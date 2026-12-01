import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {skuWeeks} from './sku-forecast';
import {indexStrategyObservations} from './strategy-memory';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
const pct=z.number().finite().min(0).max(100);
const positive=z.number().int().min(1).max(1000000000);
const weight=z.number().int().min(0).max(10000);
export const predictiveHealthPolicySchema=z.object({enabled:z.boolean(),backtestWeeks:z.number().int().min(4).max(24),minEvaluated:z.number().int().min(2).max(24),minAlerts:z.number().int().min(1).max(24),minEvents:z.number().int().min(1).max(24),minOrders:positive,minVisits:positive,minCoverageBps:z.number().int().min(1).max(10000),riskThresholdPct:pct.min(1),minPrecisionPct:pct,minLiftPp:pct,outcomeDropPct:pct.min(1),ordersDropPct:pct.min(1),conversionDropPp:pct.min(0.01),returnRisePp:z.number().finite().min(0.01).max(1000),weights:z.object({orders:weight,conversion:weight,returns:weight}).strict()}).strict().refine(p=>p.minEvaluated<=p.backtestWeeks&&p.minAlerts<=p.backtestWeeks&&p.minEvents<=p.backtestWeeks&&Object.values(p.weights).reduce((a,b)=>a+b,0)===10000,'amostra ou pesos incompatíveis');
export type PredictiveHealthPolicy=z.infer<typeof predictiveHealthPolicySchema>;
export const defaultPredictiveHealth=():PredictiveHealthPolicy=>({enabled:false,backtestWeeks:12,minEvaluated:8,minAlerts:3,minEvents:3,minOrders:10,minVisits:100,minCoverageBps:7500,riskThresholdPct:50,minPrecisionPct:60,minLiftPp:10,outcomeDropPct:20,ordersDropPct:20,conversionDropPp:1,returnRisePp:2,weights:{orders:4000,conversion:3500,returns:2500}});
export const predictiveHealthKey=(accountId:string)=>'lord_control:predictive_health:'+JSON.stringify(accountId);
export function readPredictiveHealth(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',predictiveHealthKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:predictiveHealthPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultPredictiveHealth()};
}
export const predictiveHealthInputSchema=z.object({listingId:z.string().min(1).max(200),end:date}).strict();
export type PredictiveHealthInput=z.infer<typeof predictiveHealthInputSchema>;
type Data=Record<string,unknown>;
export type HealthObservation={id:string;signature:string;capturedAt:string;orders:number|null;visits:number|null;returns:number|null};
const count=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null;
const relativeDrop=(a:number,b:number)=>(a-b)/a*100;
export function riskSignals(a:HealthObservation|null,b:HealthObservation|null,p:PredictiveHealthPolicy){
 const compatible=!!a&&!!b&&a.signature===b.signature;
 const orderReady=compatible&&a!.orders!==null&&a!.orders>=p.minOrders&&b!.orders!==null;
 const convReady=compatible&&a!.orders!==null&&b!.orders!==null&&a!.visits!==null&&b!.visits!==null&&a!.visits>=p.minVisits&&b!.visits>=p.minVisits&&a!.orders<=a!.visits&&b!.orders<=b!.visits;
 const returnReady=compatible&&a!.orders!==null&&b!.orders!==null&&a!.orders>=p.minOrders&&b!.orders>=p.minOrders&&a!.returns!==null&&b!.returns!==null;
 const orderDrop=orderReady?relativeDrop(a!.orders!,b!.orders!):null;
 const convDrop=convReady?(a!.orders!/a!.visits!-b!.orders!/b!.visits!)*100:null;
 const returnRise=returnReady?(b!.returns!/b!.orders!-a!.returns!/a!.orders!)*100:null;
 const signals=[{metric:'orders',value:orderDrop,threshold:p.ordersDropPct,weight:p.weights.orders},{metric:'conversion',value:convDrop,threshold:p.conversionDropPp,weight:p.weights.conversion},{metric:'returns',value:returnRise,threshold:p.returnRisePp,weight:p.weights.returns}].map(x=>({...x,flag:x.weight>0&&x.value!==null?x.value>=x.threshold-1e-9:null}));
 const coverageBps=signals.reduce((s,x)=>s+(x.flag!==null?x.weight:0),0);
 const scorePct=coverageBps>=p.minCoverageBps?100*signals.reduce((s,x)=>s+(x.flag===true?x.weight:0),0)/coverageBps:null;
 return {compatible,signals,coverageBps,scorePct,alert:scorePct===null?null:scorePct>=p.riskThresholdPct};
}
export function evaluateHealth(observations:(HealthObservation|null)[],p:PredictiveHealthPolicy){
 if(!p.enabled)throw Error('saúde comercial desativada');
 if(observations.length!==p.backtestWeeks+4)throw Error('quantidade de semanas incompatível');
 const n=observations.length;
 const current=riskSignals(observations[n-3]??null,observations[n-2]??null,p);
 // Never evaluate target n-1: its seven-day reporting lag is not complete at the study cutoff.
 const backtest=Array.from({length:p.backtestWeeks},(_,k)=>{
  const t=k+3,a=observations[t-3]??null,b=observations[t-2]??null,target=observations[t]??null;
  const signal=riskSignals(a,b,p);
  const actualDrop=b&&target&&b.signature===target.signature&&b.orders!==null&&b.orders>=p.minOrders&&target.orders!==null?relativeDrop(b.orders,target.orders):null;
  const event=actualDrop===null?null:actualDrop>=p.outcomeDropPct-1e-9;
  return {targetIndex:t,scorePct:signal.scorePct,coverageBps:signal.coverageBps,alert:signal.alert,actualDropPct:actualDrop,event,eligible:signal.alert!==null&&event!==null&&signal.compatible&&b?.signature===observations[n-2]?.signature};
 });
 const eligible=backtest.filter(x=>x.eligible);
 const tp=eligible.filter(x=>x.alert&&x.event).length,fp=eligible.filter(x=>x.alert&&!x.event).length,fn=eligible.filter(x=>!x.alert&&x.event).length,tn=eligible.filter(x=>!x.alert&&!x.event).length;
 const alerts=tp+fp,events=tp+fn,precisionPct=alerts?100*tp/alerts:null,recallPct=events?100*tp/events:null,baseRatePct=eligible.length?100*events/eligible.length:null,liftPp=precisionPct!==null&&baseRatePct!==null?precisionPct-baseRatePct:null;
 const validated=eligible.length>=p.minEvaluated&&alerts>=p.minAlerts&&events>=p.minEvents&&precisionPct!==null&&precisionPct>=p.minPrecisionPct&&liftPp!==null&&liftPp>0&&liftPp>=p.minLiftPp;
 const status=current.alert===null?'INSUFFICIENT_CURRENT_EVIDENCE':!validated?'BACKTEST_NOT_VALIDATED':current.alert?'RISK_SIGNAL':'NO_RISK_SIGNAL';
 return {status,current,backtest,diagnostics:{evaluated:eligible.length,alerts,events,tp,fp,fn,tn,precisionPct,recallPct,baseRatePct,liftPp,validated},retrospectiveOnly:true,calibratedProbability:false,causalProof:false,remoteWritesEnabled:false};
}
export function predictiveHealthReport(db:LocalDatabase,accountId:string,i:PredictiveHealthInput,p:PredictiveHealthPolicy,now=new Date()){
 if(!p.enabled)throw Error('saúde comercial desativada');
 if(i.end>now.toISOString().slice(0,10))throw Error('corte UTC futuro');
 const listing=db.row<{id:string;marketplace:string}>('SELECT l.id,l.marketplace FROM listings l JOIN accounts a ON a.id=l.account_id AND a.marketplace=l.marketplace WHERE l.id=? AND l.account_id=?',i.listingId,accountId);
 if(!listing)throw Error('anúncio não pertence à conta/canal');
 const weeks=skuWeeks(i.end,p.backtestWeeks+4),cutoff=i.end+'T00:00:00.000Z';
 const rows=db.rows<Data>("SELECT * FROM listing_snapshots WHERE account_id=? AND listing_id=? AND source_class='A_PRIMARY_UI' AND captured_at>? AND captured_at<=? ORDER BY captured_at DESC,id DESC LIMIT 50001",accountId,i.listingId,weeks[0]!.to+'T23:59:59.999Z',cutoff);
 if(rows.length>50000)throw Error('mais de 50000 capturas; reduza o escopo');
 const deadlines=new Map(weeks.map(w=>[w.to,new Date(Date.parse(w.to+'T00:00:00Z')+8*day).toISOString()]));
 // Enforce reporting lag for every feature and target, not merely the final study date.
 const timely=rows.filter(r=>{try{const e=JSON.parse(String(r.evidence_json));if(typeof e?.filtersAndPeriod!=='string')return false;const ends=e.filtersAndPeriod.split('|').map((x:string)=>x.split('=')).filter((x:string[])=>/^(end_date|date_to|data final|end date)$/.test(x[0]??''));if(ends.length!==1)return false;const limit=deadlines.get(ends[0][1]);return !!limit&&String(r.captured_at)<=limit;}catch{return false;}});
 const selected=indexStrategyObservations(timely,new Set(weeks.map(w=>JSON.stringify([i.listingId,w.from,w.to]))));
 const observations=weeks.map(w=>{const o=selected.get(JSON.stringify([i.listingId,w.from,w.to]));return o?{id:o.id,signature:o.signature,capturedAt:o.capturedAt,orders:count(o.metrics.orders),visits:count(o.metrics.visits),returns:count(o.metrics.returnsCount)}:null;});
 const result=evaluateHealth(observations,p);
 return {listingId:i.listingId,marketplace:listing.marketplace,cutoff, target:{from:i.end,toExclusive:new Date(Date.parse(cutoff)+7*day).toISOString().slice(0,10)},weeks:weeks.map((w,k)=>({...w,observation:observations[k]??null})),...result};
}
