import {describe,it,expect} from 'vitest';
import {evaluateRegional,defaultRegional,regionalInputSchema} from '../src/growth/regional-intelligence';
const p={...defaultRegional(),enabled:true};
const groups=[{region:'SE',orders:40,visits:600,netRevenueCents:400000,totalCostsCents:300000},{region:'NE',orders:60,visits:400,netRevenueCents:600000,totalCostsCents:450000},...['N','CO','S','UNKNOWN'].map(region=>({region,orders:0,visits:0,netRevenueCents:0,totalCostsCents:0}))];
const i=regionalInputSchema.parse({listingId:'l',from:'2025-01-01',to:'2025-02-01',scope:'mesmo anúncio',method:'mesma atribuição',reference:'relatório agregado',total:{orders:100,visits:1000,netRevenueCents:1000000,totalCostsCents:750000},groups,comparableConfirmed:true,completeCostsConfirmed:true,distinctRegionsConfirmed:true,attributableVisitsConfirmed:true});
describe('E49 regional intelligence',()=>{
 it('reconciles independent totals and distinguishes opportunity from market demand',()=>{
 const r=evaluateRegional(i,p);
 expect(r).toMatchObject({salesReconciled:true,visitsReconciled:true,financeReconciled:true,orderCoveragePct:100,visitCoveragePct:100,reviewCandidates:1,marketDemandEstimated:false});
 expect(r.rows[0]).toMatchObject({orderSharePct:40,visitSharePct:60,gapPp:20,profitCents:100000,marginPct:25,status:'REVIEW_CANDIDATE'});
 expect(r.rows[1]).toMatchObject({status:'WITHIN_LIMITS'});
 });
 it('blocks mismatches, missing visits and unconfirmed attribution',()=>{
 expect(evaluateRegional({...i,total:{...i.total,orders:101}},p)).toMatchObject({salesReconciled:false,reviewCandidates:0});
 expect(evaluateRegional({...i,groups:i.groups.map(g=>({...g,visits:null})),total:{...i.total,visits:null}},p)).toMatchObject({visitsReconciled:false,visitCoveragePct:null,reviewCandidates:0});
 expect(evaluateRegional({...i,attributableVisitsConfirmed:false},p).rows[0]?.conversionPct).toBeNull();
 expect(evaluateRegional({...i,total:{...i.total,totalCostsCents:1}},p).rows[0]?.marginPct).toBeNull();
 });
 it('enforces unique complete groups and coverage',()=>{
 expect(regionalInputSchema.safeParse({...i,groups:i.groups.slice(0,5)}).success).toBe(false);
 expect(regionalInputSchema.safeParse({...i,groups:[...i.groups.slice(0,5),i.groups[0]]}).success).toBe(false);
 const changed=i.groups.map(g=>g.region==='SE'?{...g,visits:400}:g.region==='UNKNOWN'?{...g,visits:200}:g);
 expect(evaluateRegional({...i,groups:changed},p)).toMatchObject({visitsReconciled:true,visitCoveragePct:80,reviewCandidates:0});
 });
});
