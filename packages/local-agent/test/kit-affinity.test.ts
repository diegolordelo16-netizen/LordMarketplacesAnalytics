import {describe,it,expect} from 'vitest';
import {basketAffinity,defaultKitPolicy,kitDatasetSchema,simulateKit,validateKitDataset} from '../src/growth/kit-affinity';
const p={...defaultKitPolicy(),enabled:true,minOrders:2,minPairOrders:1,minSupportPct:0,minConfidencePct:0,minLift:1};
const d=kitDatasetSchema.parse({from:'2025-01-01',to:'2025-02-01',reference:'ERP',method:'todos os pedidos pagos não cancelados',completeConfirmed:true,baskets:[['a','b'],['b','a'],['a'],['c'],['c']].map((skuIds,i)=>({skuIds,orderToken:String(i).padStart(64,'0')}))});
describe('E28 kit affinity',()=>{
 it('counts true co-purchases once per order including singles in denominator',()=>{
 const r=basketAffinity(d,p);expect(r.orders).toBe(5);expect(r.rows).toHaveLength(1);expect(r.rows[0]).toMatchObject({a:'a',b:'b',count:2,aOrders:3,bOrders:2,supportPct:40,confidenceBA:100});
 expect(r.rows[0]?.lift).toBeCloseTo(5/3);expect(r.rows[0]?.confidenceAB).toBeCloseTo(200/3);
 });
 it('blocks repeated orders, repeated items, invalid dates and insufficient sample',()=>{
 expect(()=>validateKitDataset({...d,baskets:[d.baskets[0]!,d.baskets[0]!]})).toThrow();
 expect(()=>validateKitDataset({...d,baskets:[{...d.baskets[0]!,skuIds:['a','a']}]})).toThrow();
 expect(()=>validateKitDataset({...d,to:'2025-02-30'})).toThrow();
 expect(basketAffinity(d,{...p,minOrders:6}).rows).toEqual([]);
 expect(basketAffinity(d,{...p,minLift:2}).rows).toEqual([]);
 });
 it('simulates one unit of each item using explicit other costs',()=>{
 const s={priceCents:1000,otherCostsCents:200,allOtherCostsConfirmed:true as const};
 expect(simulateKit(200,300,s,p)).toEqual({status:'MEETS_MARGIN',productCostCents:500,profitCents:300,marginPct:30});
 expect(simulateKit(null,300,s,p).profitCents).toBeNull();
 expect(simulateKit(500,500,s,p).status).toBe('BELOW_MARGIN');
 });
});
