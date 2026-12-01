import {describe,it,expect} from 'vitest';
import {evaluateSuppliers,defaultSupplier,supplierPolicySchema,supplierInputSchema} from '../src/growth/supplier-intelligence';
const p={...defaultSupplier(),enabled:true,suppliers:[{id:'A',name:'Empresa A',active:true},{id:'B',name:'Empresa B',active:true},{id:'C',name:'Empresa C',active:true}]};
const base={reference:'relatório agregado',receipt:{receivedUnits:100,landedCostCents:50000},inspection:{inspectedUnits:100,defectiveUnits:1},lead:{completedOrders:10,totalLeadDays:120},delivery:{dueOrders:10,onTimeOrders:9}};
const i=supplierInputSchema.parse({skuId:'sku',from:'2025-01-01',to:'2025-02-01',method:'mesmo SKU e recorte',groups:[{...base,supplierId:'A'},{...base,supplierId:'B',receipt:{receivedUnits:100,landedCostCents:60000}},{...base,supplierId:'C',delivery:{dueOrders:10,onTimeOrders:8}}],comparableConfirmed:true,completeAggregatesConfirmed:true,allLandedCostsConfirmed:true});
describe('E46 supplier intelligence',()=>{
 it('compares only eligible suppliers and identifies failure',()=>{
 const r=evaluateSuppliers(i,p);
 expect(r).toMatchObject({eligibleSuppliers:2,lowestObservedCostCents:500,rows:[{status:'MEETS_LIMITS',unitCostCents:500,leadDays:12,defectPct:1,onTimePct:90,costGapVsLowestEligibleCents:0},{status:'MEETS_LIMITS',costGapVsLowestEligibleCents:100},{status:'OUTSIDE_LIMITS',costGapVsLowestEligibleCents:null}]});
 });
 it('distinguishes missing evidence and inactive supplier',()=>{
 const r=evaluateSuppliers({...i,groups:[{...i.groups[0]!,inspection:undefined}]},p);
 expect(r.rows[0]).toMatchObject({status:'INSUFFICIENT_EVIDENCE',defectPct:null,checks:{quality:null}});
 expect(()=>evaluateSuppliers(i,{...p,suppliers:p.suppliers.map(x=>({...x,active:false}))})).toThrow();
 expect(supplierPolicySchema.safeParse({...p,suppliers:[p.suppliers[0],p.suppliers[0]]}).success).toBe(false);
 });
 it('rejects invalid counts, duplicate supplier and excessive dates',()=>{
 expect(supplierInputSchema.safeParse({...i,groups:[{...base,supplierId:'A',delivery:{dueOrders:1,onTimeOrders:2}}]}).success).toBe(false);
 expect(supplierInputSchema.safeParse({...i,groups:[i.groups[0],i.groups[0]]}).success).toBe(false);
 expect(()=>evaluateSuppliers(i,{...p,maxDays:30})).toThrow();
 });
});
