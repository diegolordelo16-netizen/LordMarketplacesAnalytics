import {describe,it,expect} from 'vitest';
import {rankMissionReview} from '../src/ai/autonomous-review';
import type {AgentRecommendation,AgentKey} from '../src/ai/agents';
const item=(agentKey:AgentKey,confidence:number)=>({agentKey,confidence} as AgentRecommendation);
describe('mission preferences and learned review ordering',()=>{
 it('keeps finance first and prefers focus only at equal confidence',()=>{
  const recs=[item('ads',.8),item('inventory',.8),item('finance',.7),item('conversion_cro',.9)];
  expect(rankMissionReview(recs,'STOCK',()=>undefined).map(r=>r.agentKey)).toEqual(['finance','conversion_cro','inventory','ads']);
  expect(recs[0]?.agentKey).toBe('ads');
 });
 it('deprioritizes a caution strategy without deleting evidence',()=>{
  const recs=[item('inventory',.9),item('ads',.8),item('finance',.7)];
  expect(rankMissionReview(recs,'STOCK',r=>r.agentKey==='inventory'?'CAUTION':undefined).map(r=>r.agentKey)).toEqual(['finance','ads','inventory']);
 });
});
