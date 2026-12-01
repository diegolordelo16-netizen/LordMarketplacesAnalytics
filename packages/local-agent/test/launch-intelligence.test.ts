import {describe,it,expect} from 'vitest';
import {classifyLaunchIntel,defaultLaunchIntel,launchIntelWindows,launchIntelInputSchema,launchCohorts,validateLaunchIntel} from '../src/growth/launch-intelligence';
const p={...defaultLaunchIntel(),enabled:true,windowDays:7,minCohortListings:2};
const launch=launchIntelInputSchema.parse({listingId:'l',date:'2025-01-01',reference:'registro de publicação',scopeConfirmed:true});
const a={observationId:'a',capturedAt:'2025-01-08T12:00:00.000Z',signature:'[]',orders:20,visits:100,units:25,gmvCents:100000,netRevenueCents:90000,conversionPct:20,profitCents:20000,marginPct:20000/90000*100,financeId:'f',financeSource:'F_USER_INPUT'};
const b={...a,units:30,profitCents:30000,marginPct:30000/90000*100};
describe('E40 launch intelligence',()=>{
 it('uses equal age windows and waits for closure',()=>{
 expect(launchIntelWindows(launch,p)).toEqual([{from:'2025-01-01',to:'2025-01-07'},{from:'2025-01-08',to:'2025-01-14'}]);
 expect(classifyLaunchIntel(null,null,p,[false,false]).status).toBe('AWAITING_FIRST_WINDOW');
 expect(classifyLaunchIntel(a,null,p,[true,false]).status).toBe('AWAITING_SECOND_WINDOW');
 expect(classifyLaunchIntel(a,b,p,[true,true])).toMatchObject({status:'GROWTH_AND_MARGIN_SIGNAL',unitGrowthPct:20,profitDeltaCents:10000,comparable:true});
 });
 it('blocks missing financial evidence, different filters and insufficient sample',()=>{
 expect(classifyLaunchIntel(a,{...b,signature:'different'},p,[true,true]).status).toBe('INCOMPATIBLE_OR_MISSING_WINDOWS');
 expect(classifyLaunchIntel(a,{...b,profitCents:null,marginPct:null},p,[true,true]).status).toBe('PROFIT_NOT_RECONCILED');
 expect(classifyLaunchIntel(a,{...b,orders:0},p,[true,true]).status).toBe('INSUFFICIENT_SAMPLE');
 });
 it('uses per-listing medians only for comparable sufficiently large cohorts',()=>{
 const row={launch,first:a,second:b,comparable:true};
 expect(launchCohorts([row],p)).toMatchObject([{listingCount:1,medianSecondUnits:null,status:'INSUFFICIENT_COHORT'}]);
 expect(launchCohorts([row,{...row,launch:{...launch,listingId:'l2'},second:{...b,units:40}}],p)).toMatchObject([{listingCount:2,medianSecondUnits:35,status:'AVAILABLE'}]);
 expect(launchCohorts([row,{...row,comparable:false}],p)).toMatchObject([{listingCount:1,status:'INSUFFICIENT_COHORT'}]);
 const rec={id:'id',launch,updatedAt:'2025-01-01T00:00:00Z',updatedBy:'u'};
 expect(()=>validateLaunchIntel(p,[rec,{...rec,id:'another'}])).toThrow();
 });
});
