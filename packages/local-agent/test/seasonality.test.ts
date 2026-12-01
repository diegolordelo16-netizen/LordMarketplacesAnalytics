import {describe,it,expect} from 'vitest';
import {evaluateSeasonality,defaultSeasonality,seasonalityPolicySchema} from '../src/growth/seasonality';
const p={...defaultSeasonality(),enabled:true,cycleWeeks:2,trainingCycles:2,backtestCycles:1,minCycleUnits:1};
describe('E41 seasonality',()=>{
 it('detects recurring phases with cycle-held-out validation',()=>{
  expect(evaluateSeasonality([10,30,10,30,10,30],p)).toMatchObject({status:'SEASONAL_PATTERN_OBSERVED',wapePct:0,baselineWapePct:50,improvementPp:50,phases:[{phase:1,index:50,signal:'LOW'},{phase:2,index:150,signal:'HIGH'}]});
 });
 it('does not impute missing or accept weak patterns',()=>{
  expect(evaluateSeasonality([10,null,10,30,10,30],p).status).toBe('INSUFFICIENT_EVIDENCE');
  expect(evaluateSeasonality([10,10,10,10,10,10],p).status).toBe('NO_SEASONAL_ADVANTAGE');
  expect(evaluateSeasonality([10,30,10,30,30,10],p).status).toBe('ERROR_ABOVE_LIMIT');
  expect(evaluateSeasonality([0,0,10,30,10,30],p).status).toBe('CYCLE_VOLUME_TOO_SMALL');
  expect(seasonalityPolicySchema.safeParse({...p,cycleWeeks:53}).success).toBe(false);
 });
});
