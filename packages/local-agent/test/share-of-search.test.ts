import {describe,it,expect} from 'vitest';
import {defaultShare,measureShareSnapshot,summarizeShare,shareComparison,shareStudySchema,shareWindows} from '../src/growth/share-of-search';
const p={...defaultShare(),enabled:true,depth:3,minSamples:1,minDistinctDays:1};
const snap={id:'s',term:'capacete',marketplace:'mercado_livre',captured_at:'2025-01-08T12:00:00.000Z',results_count:3};
const slots=[1,2,3].map(position=>({snapshot_id:'s',position,external_id:'l'+position,is_own:position===1?1:0,is_sponsored:position===2?1:0}));
describe('E36 share of search',()=>{
 it('measures rank weighting, organic and paid slots separately',()=>{
 const s=measureShareSnapshot(snap,slots,3)!;
 const r=summarizeShare([s],p);
 expect(r.ownSlotSharePct).toBeCloseTo(100/3);
 expect(r.ownOrganicSharePct).toBe(50);
 expect(r.ownPaidSharePct).toBe(0);
 expect(r.weightedSharePct).toBeCloseTo(100/(1+1/Math.log2(3)+0.5));
 expect(r.thirdPartyListings).toHaveLength(2);
 });
 it('rejects incomplete coverage, duplicates and unknown ownership or sponsorship',()=>{
 expect(measureShareSnapshot(snap,slots.slice(0,2),3)).toBeNull();
 expect(measureShareSnapshot(snap,[slots[0]!,slots[0]!,slots[2]!],3)).toBeNull();
 expect(measureShareSnapshot(snap,[{...slots[0]!,is_own:null},...slots.slice(1)],3)).toBeNull();
 expect(measureShareSnapshot(snap,[{...slots[0]!,is_sponsored:null},...slots.slice(1)],3)).toBeNull();
 expect(measureShareSnapshot({...snap,results_count:2},slots,3)).toBeNull();
 });
 it('does not turn insufficient samples into zero or compare missing periods',()=>{
 const a=measureShareSnapshot(snap,slots,3)!;
 const zero=measureShareSnapshot(snap,slots.map(x=>({...x,is_own:0})),3)!;
 expect(summarizeShare([zero],p).weightedSharePct).toBe(0);
 expect(summarizeShare([a],{...p,minDistinctDays:2}).weightedSharePct).toBeNull();
 expect(shareComparison(summarizeShare([zero],p),summarizeShare([a],p),p).status).toBe('VISIBILITY_GAIN');
 expect(shareComparison(summarizeShare([],p),summarizeShare([a],p),p).status).toBe('INSUFFICIENT_EVIDENCE');
 expect(shareWindows('2025-01-15',p)).toEqual({previousStart:'2025-01-01',currentStart:'2025-01-08',end:'2025-01-15'});
 });
 it('requires unique evidence ids',()=>{
 expect(shareStudySchema.safeParse({term:'capacete',end:'2025-01-15',method:'mesmo método',scope:'mesmo escopo',reference:'registro de pesquisa',previousIds:['a'],currentIds:['a'],comparableConfirmed:true,ownershipConfirmed:true}).success).toBe(false);
 });
});
