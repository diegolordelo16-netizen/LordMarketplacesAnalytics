import type {AgentContext,DirectorSynthesis} from './agents';
import {reconcileHistoricalContribution,type HistoricalScope} from '../growth/financial-opportunity';

export type DirectorPriorityInput={
 context:AgentContext;
 snapshotId:string|null;
 capturedAt:string|null;
 windowVerified:boolean;
 records:readonly Readonly<Record<string,unknown>>[];
 observedRevenue:{gmv:number|null;netRevenue:number|null};
 summary:DirectorSynthesis;
};
export const priorityOrder=['PROTECT_MARGIN','PROTECT_STOCK','COLLECT_EVIDENCE','RECONCILE_FINANCE','REVIEW_RECOMMENDATIONS','NO_ACTION'] as const;
export function directorPriority(i:DirectorPriorityInput,now=Date.now()){
 const c=i.context,scope:HistoricalScope={accountId:c.accountId,listingId:c.listingId,start:c.window.start,end:c.window.end};
 const age=i.capturedAt?now-Date.parse(i.capturedAt):NaN;
 const fresh=i.windowVerified&&!!i.snapshotId&&Number.isFinite(age)&&age>=0&&age<=Math.max(7,c.window.days)*86400000;
 const historical=reconcileHistoricalContribution(fresh?i.records:[],scope,i.observedRevenue);
 const stock=c.metrics.stockCoverageDays;
 const stockDays=fresh&&typeof stock==='number'&&Number.isFinite(stock)&&stock>=0?stock:null;
 const confidence=Number.isFinite(c.dataConfidence)&&c.dataConfidence>=0&&c.dataConfidence<=1?c.dataConfidence:0;
 const financialVerified=historical.status==='RECONCILED';
 const tier=financialVerified&&historical.profitCents!==null&&historical.profitCents<0?'PROTECT_MARGIN':
  stockDays!==null&&stockDays<7?'PROTECT_STOCK':
  !fresh||confidence<0.7?'COLLECT_EVIDENCE':
  !financialVerified?'RECONCILE_FINANCE':
  i.summary.finalAction?'REVIEW_RECOMMENDATIONS':'NO_ACTION';
 return {tier,rank:priorityOrder.indexOf(tier),evidence:{snapshotId:fresh?i.snapshotId:null,capturedAt:fresh?i.capturedAt:null,windowVerified:fresh,confidence},historical,stockDays,effort:'UNKNOWN' as const,projectedGainCents:null,mode:'RECOMMENDATION_ONLY' as const,finalActionEligible:tier==='REVIEW_RECOMMENDATIONS',recommendationForReview:tier==='REVIEW_RECOMMENDATIONS'?i.summary.finalAction?.actionProposed??null:null,requiresHumanReview:true,missingData:c.missingData};
}
