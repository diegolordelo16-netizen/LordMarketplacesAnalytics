import {describe,it,expect} from 'vitest';
import {compareBenchmark,defaultBenchmark,benchmarkInputSchema} from '../src/growth/competitive-benchmark';
const p={...defaultBenchmark(),enabled:true,minPeers:2};
const i=benchmarkInputSchema.parse({listingId:'l',metric:'conversion',from:'2025-01-01',to:'2025-01-08',scope:'mesma categoria e canal',method:'mesmo método',filters:[],peers:[{peerKey:'a',numerator:2,denominator:100,reference:'relatório a'},{peerKey:'b',numerator:4,denominator:100,reference:'relatório b'},{peerKey:'c',numerator:1,denominator:10,reference:'relatório c'}],comparableConfirmed:true,distinctPeersConfirmed:true});
describe('E39 benchmark',()=>{
 it('uses only eligible peers and reports median, quartiles and directional percentile',()=>{
 expect(compareBenchmark(i,{numerator:5,denominator:100,evidenceIds:['own']},p)).toMatchObject({ownRatePct:5,medianPct:3,p25Pct:2.5,p75Pct:3.5,gapPp:2,performancePercentile:100,eligiblePeers:2,excludedPeerKeys:['c'],status:'ABOVE_REFERENCE',marketRepresentative:false});
 });
 it('blocks missing evidence and reverses direction for return burden',()=>{
 expect(compareBenchmark(i,null,p)).toMatchObject({status:'INSUFFICIENT_EVIDENCE',ownRatePct:null});
 expect(compareBenchmark(i,{numerator:1,denominator:10,evidenceIds:[]},p).ownRatePct).toBeNull();
 expect(compareBenchmark(i,{numerator:5,denominator:100,evidenceIds:[]},{...p,minPeers:3}).medianPct).toBeNull();
 expect(compareBenchmark({...i,metric:'returnBurden'},{numerator:1,denominator:100,evidenceIds:[]},p)).toMatchObject({status:'ABOVE_REFERENCE',performancePercentile:100});
 });
 it('rejects invalid periods, duplicate peers and incompatible values',()=>{
 expect(benchmarkInputSchema.safeParse({...i,to:i.from}).success).toBe(false);
 expect(benchmarkInputSchema.safeParse({...i,peers:[i.peers[0],i.peers[0]]}).success).toBe(false);
 expect(benchmarkInputSchema.safeParse({...i,peers:[{...i.peers[0],numerator:101}]}).success).toBe(false);
 });
});
