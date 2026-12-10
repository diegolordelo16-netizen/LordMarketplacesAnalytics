import type {AgentRecommendation,AgentKey} from './agents';
export type Focus='PROFIT'|'STOCK'|'CONVERSION'|'GROWTH';
const focused:Record<Focus,readonly AgentKey[]>={PROFIT:['finance','pricing_offer'],STOCK:['inventory','forecast_planning'],CONVERSION:['conversion_cro','content_postpurchase','voice_of_customer'],GROWTH:['growth_strategy','seo_demand','keyword_rank','market_category']};
/** Rank the review queue only. Financial precedence, permissions, evidence
 * confidence and the Director's final-action guard remain unchanged. */
export function rankMissionReview(recs:readonly AgentRecommendation[],focus:Focus,history:(r:AgentRecommendation)=>string|undefined){
 const caution=(r:AgentRecommendation)=>Number(history(r)==='CAUTION');
 const group=(r:AgentRecommendation)=>r.agentKey==='finance'?0:1;
 const preferred=(r:AgentRecommendation)=>Number(focused[focus].includes(r.agentKey));
 return [...recs].sort((a,b)=>group(a)-group(b)||caution(a)-caution(b)||b.confidence-a.confidence||preferred(b)-preferred(a));
}
