import {describe,it,expect} from 'vitest';
import {compareSearchScenarios,defaultSearchSimulator,searchSimulatorInputSchema} from '../src/growth/search-simulator';
const p={...defaultSearchSimulator(),enabled:true};
const a={label:'Base',position:20,exposureBps:5000,ctrBps:1000,conversionBps:200};
const i=searchSimulatorInputSchema.parse({listingId:'l',term:'capacete',scope:'busca orgânica desktop',reference:'premissas declaradas',days:30,searches:10000,stockUnits:30,unitsPerOrder:1,ticketCents:70000,baseline:a,alternatives:[{...a,label:'Proposta',position:3,exposureBps:10000,ctrBps:2000}],assumptionsConfirmed:true});
describe('E24 search simulator',()=>{
 it('calculates a bounded conditional funnel with stock capacity',()=>{
 const r=compareSearchScenarios(i,p);
 expect(r.baseline).toMatchObject({impressions:5000,clicks:500,orders:10,revenueCents:700000});
 expect(r.alternatives[0]).toMatchObject({impressions:10000,clicks:2000,desiredOrders:40,orders:30,unservedOrders:10,stockLimited:true,revenueCents:2100000,delta:{orders:20,revenueCents:1400000}});
 expect(r).toMatchObject({positionDeterminesRates:false,remoteWritesEnabled:false});
 expect(r.alternatives[0]!.sensitivity).toHaveLength(6);
 expect(r.alternatives[0]!.sensitivity.find(s=>s.field==='exposureBps'&&s.direction===1)?.status).toBe('OUTSIDE_LIMITS');
 });
 it('does not derive CTR or revenue from rank alone',()=>{
 const r=compareSearchScenarios({...i,alternatives:[{...a,label:'Posição 1',position:1}]},p);
 expect(r.alternatives[0]!.delta).toEqual({impressions:0,clicks:0,orders:0,revenueCents:0});
 });
 it('preserves explicit zero and prevents invalid assumptions or excess bounds',()=>{
 expect(compareSearchScenarios({...i,stockUnits:0},p).alternatives[0]).toMatchObject({orders:0,stockLimited:true});
 expect(()=>compareSearchScenarios(i,{...p,maxSearches:9999})).toThrow();
 expect(()=>compareSearchScenarios(i,{...p,maxRevenueCents:1000000})).toThrow();
 expect(searchSimulatorInputSchema.safeParse({...i,alternatives:[{...a,label:'base'}]}).success).toBe(false);
 expect(searchSimulatorInputSchema.safeParse({...i,baseline:{...a,ctrBps:10001}}).success).toBe(false);
 });
});
