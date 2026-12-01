import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
const integer=(max:number)=>z.number().int().min(0).max(max);
const positive=(max:number)=>z.number().int().min(1).max(max);
export const digitalPolicySchema=z.object({enabled:z.boolean(),maxVisits:positive(10000000),maxStockUnits:positive(10000000),maxPriceCents:positive(100000000),maxAdSpendCents:integer(100000000000),maxRevenueCents:positive(1000000000000),minMarginBps:integer(10000),sensitivityPct:positive(50)}).strict();
export type DigitalPolicy=z.infer<typeof digitalPolicySchema>;
export const defaultDigital=():DigitalPolicy=>({enabled:false,maxVisits:100000,maxStockUnits:10000,maxPriceCents:1000000,maxAdSpendCents:10000000,maxRevenueCents:1000000000,minMarginBps:1500,sensitivityPct:10});
export const digitalKey=(accountId:string)=>'lord_control:digital_simulator:'+JSON.stringify(accountId);
export function readDigital(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',digitalKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:digitalPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultDigital()};
}
export const digitalScenarioSchema=z.object({
 visits:integer(10000000),conversionBps:integer(10000),unitsPerOrder:positive(100),stockUnits:integer(10000000),
 priceCents:positive(100000000),unitCostCents:integer(100000000),otherPerOrderCents:integer(100000000),
 feeBps:integer(10000),taxBps:integer(10000),adSpendCents:integer(100000000000),fixedCostsCents:integer(100000000000),
 allCostsConfirmed:z.literal(true)
}).strict().refine(x=>x.feeBps+x.taxBps<=10000,'taxas percentuais somadas excedem 100%');
export type DigitalScenario=z.infer<typeof digitalScenarioSchema>;
export const digitalInputSchema=z.object({days:positive(365),baseline:digitalScenarioSchema,proposal:digitalScenarioSchema,reference:z.string().trim().min(5).max(400)}).strict();
export type DigitalInput=z.infer<typeof digitalInputSchema>;
const roundBps=(n:bigint,bps:number)=> (n*BigInt(bps)+5000n)/10000n;
const safe=(x:bigint)=>{if(x>BigInt(Number.MAX_SAFE_INTEGER)||x<BigInt(Number.MIN_SAFE_INTEGER))throw Error('valor fora da precisão segura');return Number(x);};
export function evaluateDigital(s:DigitalScenario,p:DigitalPolicy){
 if(!p.enabled)throw Error('simulador desativado');
 if(s.visits>p.maxVisits||s.stockUnits>p.maxStockUnits||s.priceCents>p.maxPriceCents||s.adSpendCents>p.maxAdSpendCents)throw Error('cenário ultrapassa limites configurados');
 const desiredOrders=Math.floor(s.visits*s.conversionBps/10000),orders=Math.min(desiredOrders,Math.floor(s.stockUnits/s.unitsPerOrder)),units=orders*s.unitsPerOrder;
 const revenue=BigInt(units)*BigInt(s.priceCents);
 if(revenue>BigInt(p.maxRevenueCents))throw Error('receita ultrapassa limite configurado');
 const productCost=BigInt(units)*BigInt(s.unitCostCents),otherCost=BigInt(orders)*BigInt(s.otherPerOrderCents);
 const fees=roundBps(revenue,s.feeBps),taxes=roundBps(revenue,s.taxBps),ads=BigInt(s.adSpendCents),fixed=BigInt(s.fixedCostsCents);
 const totalCost=productCost+otherCost+fees+taxes+ads+fixed,profit=revenue-totalCost;
 const marginPct=revenue>0n?Number(profit)/Number(revenue)*100:null;
 const meetsMargin=revenue>0n&&profit*10000n>=revenue*BigInt(p.minMarginBps);
 return {desiredOrders,orders,units,stockLimited:orders<desiredOrders,unservedOrders:desiredOrders-orders,remainingStock:s.stockUnits-units,revenueCents:safe(revenue),productCostCents:safe(productCost),otherCostCents:safe(otherCost),feesCents:safe(fees),taxesCents:safe(taxes),adSpendCents:s.adSpendCents,fixedCostsCents:s.fixedCostsCents,totalCostCents:safe(totalCost),profitCents:safe(profit),marginPct,meetsMargin,adSpendOverRevenuePct:revenue>0n?s.adSpendCents/Number(revenue)*100:null};
}
export function compareDigital(i:DigitalInput,p:DigitalPolicy){
 const baseline=evaluateDigital(i.baseline,p),proposal=evaluateDigital(i.proposal,p);
 const sensitivity=(['priceCents','visits','conversionBps'] as const).flatMap(field=>([-1,1] as const).map(direction=>{
  const value=Math.round(i.proposal[field]*(100+direction*p.sensitivityPct)/100),candidate={...i.proposal,[field]:value};
  const parsed=digitalScenarioSchema.safeParse(candidate);
  if(!parsed.success)return {field,direction,value,status:'OUTSIDE_LIMITS',result:null,deltaProfitCents:null};
  try{const result=evaluateDigital(parsed.data,p);return {field,direction,value,status:'AVAILABLE',result,deltaProfitCents:result.profitCents-proposal.profitCents};}
  catch{return {field,direction,value,status:'OUTSIDE_LIMITS',result:null,deltaProfitCents:null};}
 }));
 return {days:i.days,baseline,proposal,delta:{orders:proposal.orders-baseline.orders,units:proposal.units-baseline.units,revenueCents:proposal.revenueCents-baseline.revenueCents,profitCents:proposal.profitCents-baseline.profitCents,marginPoints:baseline.marginPct!==null&&proposal.marginPct!==null?proposal.marginPct-baseline.marginPct:null},sensitivity,sourceClass:'F_USER_INPUT',causalProof:false,remoteWritesEnabled:false};
}
