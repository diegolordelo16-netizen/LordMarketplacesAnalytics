import {describe,it,expect} from 'vitest';
import {compareDigital,defaultDigital,digitalScenarioSchema,evaluateDigital} from '../src/growth/digital-simulator';
const p={...defaultDigital(),enabled:true};
const s=digitalScenarioSchema.parse({visits:1000,conversionBps:500,unitsPerOrder:2,stockUnits:60,priceCents:1000,unitCostCents:300,otherPerOrderCents:100,feeBps:1000,taxBps:500,adSpendCents:2000,fixedCostsCents:1000,allCostsConfirmed:true});
describe('E31 digital simulator',()=>{
 it('caps orders by whole units and calculates all costs',()=>{
 expect(evaluateDigital(s,p)).toMatchObject({desiredOrders:50,orders:30,units:60,stockLimited:true,unservedOrders:20,revenueCents:60000,productCostCents:18000,otherCostCents:3000,feesCents:6000,taxesCents:3000,totalCostCents:33000,profitCents:27000,marginPct:45});
 });
 it('preserves fixed and ad costs without sales',()=>{
 expect(evaluateDigital({...s,stockUnits:0},p)).toMatchObject({orders:0,revenueCents:0,profitCents:-3000,marginPct:null,meetsMargin:false,adSpendOverRevenuePct:null});
 });
 it('blocks policy limits and incomplete cost assumptions',()=>{
 expect(()=>evaluateDigital(s,{...p,maxVisits:999})).toThrow();
 expect(()=>evaluateDigital(s,{...p,maxRevenueCents:59999})).toThrow();
 expect(digitalScenarioSchema.safeParse({...s,feeBps:9000,taxBps:2000}).success).toBe(false);
 expect(digitalScenarioSchema.safeParse({...s,allCostsConfirmed:false}).success).toBe(false);
 });
 it('compares alternatives independently and marks sensitivity beyond bounds',()=>{
 const r=compareDigital({days:30,baseline:s,proposal:{...s,priceCents:1100},reference:'cenário declarado'},{...p,maxPriceCents:1100});
 expect(r.delta).toMatchObject({revenueCents:6000,profitCents:5100,orders:0});
 expect(r.sensitivity).toHaveLength(6);
 expect(r.sensitivity.find(x=>x.field==='priceCents'&&x.direction===1)?.status).toBe('OUTSIDE_LIMITS');
 expect(r.sensitivity.find(x=>x.field==='visits'&&x.direction===1)?.deltaProfitCents).toBe(0);
 });
});
