import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
const nonnegative=(max:number)=>z.number().int().min(0).max(max);
const positive=(max:number)=>z.number().int().min(1).max(max);
const bps=nonnegative(10000);
export const searchSimulatorPolicySchema=z.object({enabled:z.boolean(),maxSearches:positive(100000000),maxPosition:positive(10000),maxAlternatives:positive(10),maxRevenueCents:positive(1000000000000),maxStockUnits:positive(100000000),sensitivityPct:positive(50)}).strict();
export type SearchSimulatorPolicy=z.infer<typeof searchSimulatorPolicySchema>;
export const defaultSearchSimulator=():SearchSimulatorPolicy=>({enabled:false,maxSearches:1000000,maxPosition:100,maxAlternatives:5,maxRevenueCents:1000000000,maxStockUnits:100000,sensitivityPct:10});
export const searchSimulatorKey=(accountId:string)=>'lord_control:search_simulator:'+JSON.stringify(accountId);
export function readSearchSimulator(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',searchSimulatorKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:searchSimulatorPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultSearchSimulator()};
}
const scenario=z.object({label:z.string().trim().min(1).max(80),position:positive(10000),exposureBps:bps,ctrBps:bps,conversionBps:bps}).strict();
export type SearchScenario=z.infer<typeof scenario>;
export const searchSimulatorInputSchema=z.object({listingId:z.string().min(1).max(200),term:z.string().trim().min(2).max(200),scope:z.string().trim().min(5).max(400),reference:z.string().trim().min(5).max(400),days:positive(365),searches:nonnegative(100000000),stockUnits:nonnegative(100000000),unitsPerOrder:positive(100),ticketCents:positive(100000000),baseline:scenario,alternatives:z.array(scenario).min(1).max(10),assumptionsConfirmed:z.literal(true)}).strict().refine(i=>new Set([i.baseline,...i.alternatives].map(s=>s.label.toLowerCase())).size===1+i.alternatives.length,'rótulos de cenários duplicados');
export type SearchSimulatorInput=z.infer<typeof searchSimulatorInputSchema>;
function floorRate(n:number,r:number){return Number(BigInt(n)*BigInt(r)/10000n);}
export function evaluateSearchScenario(i:SearchSimulatorInput,s:SearchScenario,p:SearchSimulatorPolicy){
 if(!p.enabled)throw Error('simulador desativado');
 if(i.searches>p.maxSearches||i.stockUnits>p.maxStockUnits||i.alternatives.length>p.maxAlternatives||s.position>p.maxPosition)throw Error('premissa ultrapassa limites configurados');
 const impressions=floorRate(i.searches,s.exposureBps),clicks=floorRate(impressions,s.ctrBps),desiredOrders=floorRate(clicks,s.conversionBps);
 const orders=Math.min(desiredOrders,Math.floor(i.stockUnits/i.unitsPerOrder)),units=orders*i.unitsPerOrder;
 const revenue=BigInt(orders)*BigInt(i.ticketCents);
 if(revenue>BigInt(p.maxRevenueCents))throw Error('receita ultrapassa limite configurado');
 return {label:s.label,position:s.position,impressions,clicks,desiredOrders,orders,units,unservedOrders:desiredOrders-orders,stockLimited:desiredOrders>orders,remainingStock:i.stockUnits-units,revenueCents:Number(revenue),assumptions:s};
}
export function compareSearchScenarios(i:SearchSimulatorInput,p:SearchSimulatorPolicy){
 const baseline=evaluateSearchScenario(i,i.baseline,p);
 const alternatives=i.alternatives.map(s=>{
  const r=evaluateSearchScenario(i,s,p);
  const sensitivity=(['exposureBps','ctrBps','conversionBps'] as const).flatMap(field=>([-1,1] as const).map(direction=>{
   const value=Math.round(s[field]*(100+direction*p.sensitivityPct)/100),parsed=scenario.safeParse({...s,[field]:value});
   if(!parsed.success)return {field,direction,value,status:'OUTSIDE_LIMITS',orders:null,revenueCents:null};
   try{const x=evaluateSearchScenario(i,parsed.data,p);return {field,direction,value,status:'AVAILABLE',orders:x.orders,revenueCents:x.revenueCents};}catch{return {field,direction,value,status:'OUTSIDE_LIMITS',orders:null,revenueCents:null};}
  }));
  return {...r,delta:{impressions:r.impressions-baseline.impressions,clicks:r.clicks-baseline.clicks,orders:r.orders-baseline.orders,revenueCents:r.revenueCents-baseline.revenueCents},sensitivity};
 });
 return {days:i.days,term:i.term,baseline,alternatives,sourceClass:'F_USER_INPUT',positionDeterminesRates:false,causalProof:false,remoteWritesEnabled:false};
}
