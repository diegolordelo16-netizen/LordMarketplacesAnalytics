import {describe,it,expect} from 'vitest';
import {evaluateFreight,defaultFreight,freightInputSchema} from '../src/growth/freight-intelligence';
const p={...defaultFreight(),enabled:true};
const i=freightInputSchema.parse({listingId:'l',from:'2025-01-01',to:'2025-01-08',scope:'mesmo anúncio e período',method:'mesma metodologia',referenceRegion:'SE',referenceMode:'STANDARD',adjustmentBps:-1000,groups:[{region:'SE',mode:'STANDARD',orders:20,netRevenueCents:200000,sellerFreightCents:20000,otherCostsCents:140000,reference:'relatório a'},{region:'SE',mode:'EXPRESS',orders:20,netRevenueCents:200000,sellerFreightCents:30000,otherCostsCents:140000,reference:'relatório b'},{region:'NE',mode:'STANDARD',orders:20,netRevenueCents:200000,sellerFreightCents:40000,otherCostsCents:170000,reference:'relatório c'}],comparableConfirmed:true,completeCostsConfirmed:true,distinctGroupsConfirmed:true});
describe('E42 freight',()=>{
 it('compares within region and mode and retains losses',()=>{
 const r=evaluateFreight(i,p);
 expect(r.rows[0]).toMatchObject({profitCents:40000,averageFreightCents:1000,marginPct:20,versusMode:null,scenario:{freightCents:18000,profitCents:42000,profitDeltaCents:2000}});
 expect(r.rows[1]).toMatchObject({versusMode:{freightGapCents:500,profitGapCents:-500,status:'MORE_EXPENSIVE'},versusRegion:null});
 expect(r.rows[2]).toMatchObject({profitCents:-10000,versusRegion:{freightGapCents:1000},versusMode:null});
 expect(r.regionalReconciliationVerified).toBe(false);
 });
 it('blocks insufficient samples and incompatible scope',()=>{
 const r=evaluateFreight({...i,groups:[{...i.groups[0]!,orders:1},i.groups[1]!]},p);
 expect(r.rows[0]).toMatchObject({eligible:false,profitCents:null,scenario:null});
 expect(r.rows[1]?.versusMode).toBeNull();
 expect(()=>evaluateFreight({...i,adjustmentBps:3001},p)).toThrow();
 expect(freightInputSchema.safeParse({...i,groups:[i.groups[0],i.groups[0]]}).success).toBe(false);
 expect(freightInputSchema.safeParse({...i,to:'2025-02-30'}).success).toBe(false);
 });
 it('handles zero revenue and rounds scenario to cents',()=>{
 const r=evaluateFreight({...i,groups:[{...i.groups[0]!,netRevenueCents:0,sellerFreightCents:15},i.groups[1]!]},p);
 expect(r.rows[0]).toMatchObject({marginPct:null,scenario:{freightCents:14,marginPct:null}});
 });
});
