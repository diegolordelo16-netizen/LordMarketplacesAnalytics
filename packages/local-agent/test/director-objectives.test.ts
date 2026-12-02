import {describe,it,expect} from 'vitest';
import {AGENT_KEYS,type AgentContext} from '../src/ai/agents';
import {DIRECTOR_GOALS,DIRECTOR_SPECIALISTS,defaultDirectorPolicy,directorPolicySchema,selectDirectorSpecialists,previewDirector} from '../src/ai/director-objectives';

describe('Lord Director objective selection — issue 79',()=>{
 const policy={enabled:true,objectives:[{goal:'SEO',weight:100},{goal:'STOCK',weight:20}],maxSpecialists:3};
 const context:AgentContext={accountId:'fixture',listingId:'fixture-listing',marketplace:'mercado_livre',window:{start:'2026-11-01T00:00:00Z',end:'2026-11-30T23:59:59Z',days:30},metrics:{keywordCoveragePct:20,contributionMarginPct:-5},dataConfidence:0.9,missingData:[]};
 it('is opt-in and never runs with a disabled policy',()=>{
  expect(selectDirectorSpecialists(defaultDirectorPolicy())).toEqual([]);
  expect(previewDirector({...policy,enabled:false},context)).toMatchObject({specialists:[],recommendations:[],finalAction:null});
 });
 it('covers the complete existing specialist inventory without new engines',()=>{
  expect(new Set(DIRECTOR_GOALS.flatMap(g=>DIRECTOR_SPECIALISTS[g]))).toEqual(new Set(AGENT_KEYS));
 });
 it('ranks by weighted goals, reserves finance and enforces a hard bound',()=>{
  const selected=selectDirectorSpecialists(policy);
  expect(selected).toHaveLength(3);
  expect(selected[0]).toBe('finance');
  expect(selected).toContain('seo_demand');
  expect(selected).not.toContain('inventory');
  expect(selectDirectorSpecialists({...policy,objectives:[...policy.objectives].reverse()})).toEqual(selected);
  expect(selectDirectorSpecialists({...policy,maxSpecialists:1})).toEqual(['finance']);
 });
 it('rejects malformed or duplicate objectives rather than silently normalizing',()=>{
  expect(directorPolicySchema.safeParse({...policy,objectives:[policy.objectives[0],policy.objectives[0]]}).success).toBe(false);
  expect(directorPolicySchema.safeParse({...policy,objectives:[]}).success).toBe(false);
  expect(directorPolicySchema.safeParse({...policy,maxSpecialists:15}).success).toBe(false);
  expect(directorPolicySchema.safeParse({...policy,objectives:[{goal:'EXECUTE',weight:100}]}).success).toBe(false);
 });
 it('retains financial precedence, missing evidence handling and no invented impact',()=>{
  const negative=previewDirector(policy,context);
  expect(negative.mode).toBe('RECOMMENDATION_ONLY');
  expect(negative.conflicts.length).toBeGreaterThan(0);
  expect(negative.recommendations.every(r=>r.impactRange===null)).toBe(true);
  expect(negative.finalAction?.agentKey).not.toBe('seo_demand');
  expect(previewDirector(policy,{...context,dataConfidence:0.2}).finalAction).toBeNull();
  expect(previewDirector(policy,{...context,metrics:{keywordCoveragePct:20}}).finalAction?.agentKey).not.toBe('seo_demand');
 });
});
