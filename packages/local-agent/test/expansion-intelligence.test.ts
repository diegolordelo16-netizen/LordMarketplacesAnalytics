import {describe,it,expect} from 'vitest';
import {evaluateExpansion,defaultExpansion,expansionInputSchema} from '../src/growth/expansion-intelligence';
const p={...defaultExpansion(),enabled:true};
const base={monthlyUnits:100,netPriceCents:10000,commissionBps:1000,adsBps:500,taxBps:500,logisticsPerUnitCents:1000,otherPerUnitCents:500,monthlyFixedCents:10000};
const i=expansionInputSchema.parse({skuId:'sku',channel:'Canal B',reference:'premissas documentadas',method:'estimativa de custos',horizonMonths:3,investmentCents:30000,scenarios:{conservative:{...base,monthlyUnits:50},base,optimistic:{...base,monthlyUnits:150}},allCostsConfirmed:true,assumptionsConfirmed:true});
describe('E48 expansion',()=>{
 it('calculates contribution, break-even and simple payback',()=>{
 const r=evaluateExpansion(i,4000,p);
 expect(r).toMatchObject({eligibleForReview:true,rows:[{contributionPerUnitCents:2500,monthlyProfitCents:115000,breakEvenUnits:4,paybackMonths:1,horizonResultCents:315000,modeledPeakDeficitCents:30000},{monthlyProfitCents:240000},{monthlyProfitCents:365000}]});
 });
 it('blocks absent cost and investment limits and rejects invalid rates',()=>{
 expect(evaluateExpansion(i,null,p)).toMatchObject({status:'MISSING_COST',rows:[]});
 expect(()=>evaluateExpansion(i,4000,{...p,maxInvestmentCents:1})).toThrow();
 expect(expansionInputSchema.safeParse({...i,scenarios:{...i.scenarios,base:{...base,commissionBps:10000}}}).success).toBe(false);
 });
 it('does not treat zero demand or a negative contribution as viable',()=>{
 const r=evaluateExpansion({...i,scenarios:{...i.scenarios,conservative:{...base,monthlyUnits:0}}},9000,p);
 expect(r).toMatchObject({eligibleForReview:false,rows:[{monthlyProfitCents:-10000,marginPct:null,breakEvenUnits:null,paybackMonths:null,modeledPeakDeficitCents:60000},{eligible:false},{eligible:false}]});
 });
});
