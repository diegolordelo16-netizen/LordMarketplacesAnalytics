import {z} from 'zod';
import {AGENT_KEYS,runAgents,synthesize,type AgentKey,type AgentContext} from './agents';

/** Initial Director objective catalog. No external calls, writes or execution authority. */
export const DIRECTOR_GOALS=['PROFIT','MARGIN','CONVERSION','STOCK','ACQUISITION','SEO','GROWTH'] as const;
export type DirectorGoal=(typeof DIRECTOR_GOALS)[number];
export const DIRECTOR_SPECIALISTS:Readonly<Record<DirectorGoal,readonly AgentKey[]>>={
 PROFIT:['finance','pricing_offer','ads','inventory'],
 MARGIN:['finance','pricing_offer','competition'],
 CONVERSION:['conversion_cro','content_postpurchase','voice_of_customer','performance_experiments'],
 STOCK:['inventory','forecast_planning','finance'],
 ACQUISITION:['ads','competition','conversion_cro','market_category'],
 SEO:['seo_demand','keyword_rank','market_category'],
 GROWTH:['growth_strategy','forecast_planning','performance_experiments','finance'],
};
export const directorObjectiveSchema=z.object({
 goal:z.enum(DIRECTOR_GOALS),weight:z.number().int().min(1).max(100)
}).strict();
export const directorPolicySchema=z.object({
 enabled:z.boolean(),
 automatic:z.boolean().default(false),
 collectEvidence:z.boolean().default(false),
 officialApiEvidence:z.boolean().optional(),
 objectives:z.array(directorObjectiveSchema).max(DIRECTOR_GOALS.length).refine(v=>new Set(v.map(o=>o.goal)).size===v.length,'objetivos duplicados'),
 maxSpecialists:z.number().int().min(1).max(14)
}).strict().refine(v=>!v.enabled||v.objectives.length>0,'selecione objetivos antes de ativar');
export type DirectorPolicy=z.infer<typeof directorPolicySchema>;
export const defaultDirectorPolicy=():DirectorPolicy=>({enabled:false,automatic:false,collectEvidence:false,objectives:[],maxSpecialists:14});

/** Always reserve the financial specialist; objective weights rank the other specialists.
 * Selection is deterministic, bounded and never expands the caller's permissions.
 * Scope, current policy and authorization must be checked by the service before use.
 */
export function selectDirectorSpecialists(raw:unknown):AgentKey[]{
 const policy=directorPolicySchema.parse(raw);
 if(!policy.enabled)return [];
 const scores=new Map<AgentKey,number>();
 for(const objective of policy.objectives){
  for(const key of DIRECTOR_SPECIALISTS[objective.goal]){
   scores.set(key,(scores.get(key)??0)+objective.weight);
  }
 }
 scores.delete('finance');
 const rank=[...scores.keys()].sort((a,b)=>(scores.get(b)??0)-(scores.get(a)??0)||AGENT_KEYS.indexOf(a)-AGENT_KEYS.indexOf(b));
 return ['finance',...rank.slice(0,policy.maxSpecialists-1)];
}

/** Pure recommendation-only preview from an already validated service context.
 * Not a scheduler, publisher, evidence collector or authorization boundary.
 */
export function previewDirector(raw:unknown,context:AgentContext){
 const specialists=selectDirectorSpecialists(raw);
 const synthesis=synthesize(runAgents(specialists,context),context);
 return {mode:'RECOMMENDATION_ONLY' as const,specialists,...synthesis};
}
