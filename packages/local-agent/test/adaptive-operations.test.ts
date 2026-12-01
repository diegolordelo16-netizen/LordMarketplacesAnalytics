import {describe,it,expect} from 'vitest';
import {defaultAdaptiveOps,degradation,quotaProjection,chooseEconomical,evidenceConsensus,commercialLearning} from '../src/ai/adaptive-operations';
describe('4.0.6 adaptive operations',()=>{
 const p={...defaultAdaptiveOps,costOptimization:true,minimumSamples:3};
 const good={samples:5,successes:5,valid:5,invalid:0,latency:100,cost:0.001};
 it('detects quality drop only with sufficient separate observations',()=>{
  expect(degradation({...good,valid:3,invalid:2},good,p)).toMatchObject({status:'DEGRADED',drop:40});
  expect(degradation({...good,valid:1,invalid:1},good,p).status).toBe('INSUFFICIENT');
 });
 it('projects local consumption without inventing remaining provider quota',()=>{
  expect(quotaProjection(100,100,0).hoursAtConstantRate).toBe(0);
  expect(quotaProjection(100,0,0).hoursAtConstantRate).toBeNull();
  expect(quotaProjection(100,90,168)).toMatchObject({remaining:10,hoursAtConstantRate:10,warning:'WATCH'});
 });
 it('optimizes cost only among qualified slots of equal priority',()=>{
  const a={priority:1,s:good},b={priority:1,s:{...good,cost:0}},c={priority:1,s:{...good,valid:1,invalid:4,cost:0}},d={priority:2,s:{...good,cost:0}};
  expect(chooseEconomical([a,c,b,d],e=>e.s,e=>e.priority,p)).toEqual([b,c,a,d]);
 });
 it('does not let majority override observed zero or duplicate votes',()=>{
  const s=[{id:'s',pageKind:'sales',referenceAt:'2026-12-01',sourceClass:'OBSERVED',metrics:{orders:0}}];
  const r=(value:number)=>({claims:[{snapshotId:'s',metric:'orders',value}]});
  expect(evidenceConsensus([r(5),r(5),r(0)],s)[0]).toMatchObject({observed:0,supported:1,contradicted:2,status:'SUPPORTED_WITH_DIVERGENCE'});
  expect(evidenceConsensus([r(0),r(0)],s)[0]?.status).toBe('CORROBORATED');
  expect(evidenceConsensus([r(0)],[])[0]?.status).toBe('UNVERIFIABLE');
  expect(evidenceConsensus([{claims:[...r(0).claims,...r(1).claims]}],s)[0]?.supported).toBe(0);
 });
 it('keeps commercial observations segregated by source and avoids causal claims',()=>{
  const o={agent:'ads',source:'F_USER_INPUT',success:true,baseline:{orders:0},after:{orders:3}};
  const result=commercialLearning([o,o,o,{...o,source:'A_PRIMARY_UI'}]);
  expect(result[0]).toMatchObject({count:3,meanDelta:3,status:'OBSERVED_PATTERN',causal:false});
  expect(result[1]?.status).toBe('INSUFFICIENT');
 });
});
