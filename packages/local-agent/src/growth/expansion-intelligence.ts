import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {kitCosts} from './kit-affinity';
const money=z.number().int().min(0).max(1000000000000);
const unitMoney=z.number().int().min(0).max(100000000);
const units=z.number().int().min(0).max(1000000);
const bps=z.number().int().min(0).max(10000);
export const expansionPolicySchema=z.object({enabled:z.boolean(),maxInvestmentCents:money,maxMonthlyUnits:units.min(1),maxHorizonMonths:z.number().int().min(1).max(36),minMarginPct:z.number().finite().min(0).max(100)}).strict();
export type ExpansionPolicy=z.infer<typeof expansionPolicySchema>;
export const defaultExpansion=():ExpansionPolicy=>({enabled:false,maxInvestmentCents:10000000,maxMonthlyUnits:10000,maxHorizonMonths:12,minMarginPct:10});
export const expansionKey=(accountId:string)=>'lord_control:expansion_intelligence:'+JSON.stringify(accountId);
export function readExpansion(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',expansionKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:expansionPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultExpansion()};
}
const scenario=z.object({monthlyUnits:units,netPriceCents:unitMoney.min(1),commissionBps:bps,adsBps:bps,taxBps:bps,logisticsPerUnitCents:unitMoney,otherPerUnitCents:unitMoney,monthlyFixedCents:money}).strict().refine(x=>x.commissionBps+x.adsBps+x.taxBps<=10000,'taxas totais excedem 100%');
export const expansionInputSchema=z.object({skuId:z.string().min(1).max(200),channel:z.string().trim().min(2).max(100),reference:z.string().trim().min(5).max(400),method:z.string().trim().min(5).max(400),horizonMonths:z.number().int().min(1).max(36),investmentCents:money,scenarios:z.object({conservative:scenario,base:scenario,optimistic:scenario}).strict(),allCostsConfirmed:z.literal(true),assumptionsConfirmed:z.literal(true)}).strict().refine(i=>i.scenarios.conservative.monthlyUnits<=i.scenarios.base.monthlyUnits&&i.scenarios.base.monthlyUnits<=i.scenarios.optimistic.monthlyUnits,'ordem de volume incompatível');
export type ExpansionInput=z.infer<typeof expansionInputSchema>;
const safe=(x:bigint)=>{const n=Number(x);if(!Number.isSafeInteger(n))throw Error('valor fora da precisão segura');return n;};
export function evaluateExpansion(i:ExpansionInput,cost:number|null,p:ExpansionPolicy){
 if(!p.enabled)throw Error('expansão desativada');
 if(i.horizonMonths>p.maxHorizonMonths||i.investmentCents>p.maxInvestmentCents||Object.values(i.scenarios).some(x=>x.monthlyUnits>p.maxMonthlyUnits))throw Error('cenário acima dos limites');
 if(cost===null||!Number.isSafeInteger(cost)||cost<0)return {status:'MISSING_COST',rows:[],eligibleForReview:false,forecast:false,remoteWritesEnabled:false};
 const rows=Object.entries(i.scenarios).map(([name,x])=>{
  const price=BigInt(x.netPriceCents),n=BigInt(x.monthlyUnits),fixed=BigInt(x.monthlyFixedCents),investment=BigInt(i.investmentCents);
  const fee=(price*BigInt(x.commissionBps+x.adsBps+x.taxBps)+9999n)/10000n;
  const contribution=price-fee-BigInt(cost)-BigInt(x.logisticsPerUnitCents)-BigInt(x.otherPerUnitCents);
  const revenue=n*price,profit=n*contribution-fixed,cumulative=profit*BigInt(i.horizonMonths)-investment;
  const breakEven=contribution>0n?safe((fixed+contribution-1n)/contribution):null;
  const payback=investment===0n?0:profit>0n?safe((investment+profit-1n)/profit):null;
  const margin=revenue>0n?safe(profit)/safe(revenue)*100:null;
  const eligible=margin!==null&&margin>=p.minMarginPct&&profit>0n&&cumulative>=0n;
  return {name,monthlyUnits:x.monthlyUnits,feePerUnitCents:safe(fee),contributionPerUnitCents:safe(contribution),monthlyRevenueCents:safe(revenue),monthlyProfitCents:safe(profit),marginPct:margin,breakEvenUnits:breakEven,paybackMonths:payback,horizonResultCents:safe(cumulative),modeledPeakDeficitCents:safe(cumulative< -investment?-cumulative:investment),eligible};
 });
 const eligibleForReview=rows.every(x=>x.eligible);
 return {status:eligibleForReview?'REVIEW_CANDIDATE':'OUTSIDE_LIMITS',rows,eligibleForReview,forecast:false,remoteWritesEnabled:false};
}
export function expansionReport(db:LocalDatabase,accountId:string,i:ExpansionInput,p:ExpansionPolicy,now=new Date()){
 const sku=kitCosts(db,accountId,now).get(i.skuId);
 if(!sku)throw Error('SKU não pertence à conta');
 return {accountId,skuId:i.skuId,sku:sku.sku,channel:i.channel,reference:i.reference,method:i.method,horizonMonths:i.horizonMonths,investmentCents:i.investmentCents,unitCostCents:sku.costCents,costId:sku.costId,costVersion:sku.version,source:'F_USER_INPUT',workingCapitalModeled:false,causalProof:false,...evaluateExpansion(i,sku.costCents,p)};
}
