import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {compareDirectorObservations,directorObservationSchema,observedWindow,type ObservedWindow} from '../ai/director-learning';
const sourceSchema=z.enum(['A_PRIMARY_UI','B_PLATFORM_EXPORT','F_USER_INPUT']);
export const learningPolicySchema=z.object({
 enabled:z.boolean(),days:z.number().int().min(7).max(365),
 minObservations:z.number().int().min(3).max(1000),
 minSampleSize:z.number().int().min(1).max(1000000),
 warnBelowPct:z.number().int().min(0).max(95),
 positiveAtPct:z.number().int().min(5).max(100),
 sources:z.array(sourceSchema).min(1).max(3).refine(v=>new Set(v).size===v.length),
}).strict().refine(v=>v.warnBelowPct<v.positiveAtPct,'limiares devem ser ordenados');
export type LearningPolicy=z.infer<typeof learningPolicySchema>;
export const defaultLearningPolicy=():LearningPolicy=>({enabled:false,days:90,minObservations:5,minSampleSize:10,warnBelowPct:40,positiveAtPct:75,sources:['A_PRIMARY_UI','B_PLATFORM_EXPORT']});
export const learningKey=(accountId:string)=>'lord_control:learning:'+JSON.stringify(accountId);
export function readLearningPolicy(db:LocalDatabase,accountId:string){
 const row=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',learningKey(accountId));
 return row?z.object({revision:z.string().uuid(),policy:learningPolicySchema}).strict().parse(JSON.parse(row.value_json)):{revision:null,policy:defaultLearningPolicy()};
}
const outcomeSchema=z.object({success:z.boolean(),measuredAt:z.string().datetime(),baseline:z.record(z.string(),z.number().finite()),after:z.record(z.string(),z.number().finite()),sampleSize:z.number().int().min(1).max(10000000),source:sourceSchema});
export function learningActionKey(agent:string,action:string){return agent+':'+createHash('sha256').update(action).digest('hex');}
type VerifiedReceipt={id:string;user_id:string;account_id:string;listing_id:string;plan_id:string;recommendation_id:string;before_snapshot_id:string;after_snapshot_id:string;metric:string;applied_at:string;baseline_value:number;after_value:number;sample_size:number;action_key:string};
type Group={key:string;agentKey:string;action:string;observations:number;successes:number;failures:number;sources:Record<string,number>};
export function observedLearning(db:LocalDatabase,accountId:string,policy:LearningPolicy,now=new Date(),verifiedOnly=false,verifiedOwner?:string){
 const base={accountId,policy,generatedAt:now.toISOString(),causalProof:false,groups:[] as Array<Group&{observedSuccessPct:number;status:string}>};
 if(!policy.enabled)return {...base,status:'DISABLED',excluded:0};
 const from=new Date(now.getTime()-policy.days*86400000).toISOString();
 const rows=db.rows<{agent_key:string;action_proposed:string;created_at:string;decision:string;outcome_json:string;feedback_at:string;recommendation_id:string;listing_id:string;feedback_id:string}>(`SELECT a.agent_key,r.action_proposed,r.created_at,f.decision,f.outcome_json,f.created_at feedback_at,r.id recommendation_id,r.listing_id,f.id feedback_id
 FROM agent_recommendations r JOIN agent_runs a ON a.id=r.agent_run_id AND a.account_id=r.account_id
 JOIN human_feedback f ON f.id=(SELECT ff.id FROM human_feedback ff WHERE ff.recommendation_id=r.id ORDER BY ff.created_at DESC,ff.rowid DESC LIMIT 1)
 WHERE r.account_id=? AND r.action_proposed IS NOT NULL AND f.created_at>=? AND f.created_at<=? AND f.decision IN ('IMPLEMENTADO','FALHOU') AND f.outcome_json IS NOT NULL
 AND (?=0 OR EXISTS(SELECT 1 FROM director_verified_outcomes v WHERE v.feedback_id=f.id AND v.account_id=r.account_id AND v.recommendation_id=r.id AND (? IS NULL OR v.user_id=?)))
 ORDER BY f.created_at DESC,r.id LIMIT 50001`,accountId,from,now.toISOString(),verifiedOnly?1:0,verifiedOwner??null,verifiedOwner??null);
 if(rows.length>50000)return {...base,status:'LIMIT_EXCEEDED',excluded:0};
 const grouped=new Map<string,Group>();let excluded=0;
 const acceptedWindows=new Map<string,ObservedWindow[]>();
 let overlapExcluded=0,receiptExcluded=0;
 for(const row of rows){
  let parsed:ReturnType<typeof outcomeSchema.safeParse>;
  try{parsed=outcomeSchema.safeParse(JSON.parse(row.outcome_json));}catch{excluded++;continue;}
  if(!parsed.success){excluded++;continue;}
  const o=parsed.data;
  if(!policy.sources.includes(o.source)||o.sampleSize<policy.minSampleSize||o.measuredAt<from||Date.parse(o.measuredAt)<Date.parse(row.created_at)||Date.parse(o.measuredAt)>now.getTime()||!Object.keys(o.baseline).some(k=>Object.hasOwn(o.after,k))){excluded++;continue;}
  const key=learningActionKey(row.agent_key,row.action_proposed);
  if(verifiedOnly){
   // Revalidate the recorded observation against the actual source receipts.
   // For a given strategy and listing, repeated/overlapping windows cannot
   // be counted as independent outcomes, even with different snapshot IDs.
   try{
    const v=db.row<VerifiedReceipt>('SELECT * FROM director_verified_outcomes WHERE feedback_id=? AND recommendation_id=? AND account_id=? AND listing_id=?',row.feedback_id,row.recommendation_id,accountId,row.listing_id);
    if(!v||v.action_key!==key||(verifiedOwner!==undefined&&v.user_id!==verifiedOwner)||o.source!=='A_PRIMARY_UI')throw Error('recibo incompatível');
    const input=directorObservationSchema.parse({accountId,planId:v.plan_id,recommendationId:v.recommendation_id,beforeSnapshotId:v.before_snapshot_id,afterSnapshotId:v.after_snapshot_id,appliedAt:v.applied_at,metric:v.metric,confirmed:true});
    const measured=compareDirectorObservations(db,input,row.listing_id,row.created_at,e=>observedWindow(e,now.getTime()),policy.minSampleSize,now.getTime());
    if(measured.baseline!==v.baseline_value||measured.observed!==v.after_value||measured.sample!==v.sample_size||measured.baseline!==o.baseline[v.metric]||measured.observed!==o.after[v.metric]||measured.sample!==o.sampleSize||measured.measuredAt!==o.measuredAt||measured.improved!==o.success||row.decision!==(measured.improved?'IMPLEMENTADO':'FALHOU'))throw Error('observação divergente');
    const windowKey=JSON.stringify([key,row.listing_id]),prior=acceptedWindows.get(windowKey)??[];
    if(measured.windows.some(w=>prior.some(p=>w.from<=p.to&&p.from<=w.to))){excluded++;overlapExcluded++;continue;}
    acceptedWindows.set(windowKey,[...prior,...measured.windows]);
   }catch{excluded++;receiptExcluded++;continue;}
  }
  const g=grouped.get(key)??{key,agentKey:row.agent_key,action:row.action_proposed,observations:0,successes:0,failures:0,sources:{}};
  g.observations++;
  const success=row.decision==='IMPLEMENTADO'&&o.success===true;
  if(success)g.successes++;else g.failures++;
  g.sources[o.source]=(g.sources[o.source]??0)+1;
  grouped.set(key,g);
 }
 const groups=[...grouped.values()].map(g=>{
  const observedSuccessPct=g.successes/g.observations*100;
  return {...g,observedSuccessPct,status:g.observations<policy.minObservations?'INSUFFICIENT':observedSuccessPct<=policy.warnBelowPct?'CAUTION':observedSuccessPct>=policy.positiveAtPct?'POSITIVE_OBSERVATION':'MIXED'};
 }).sort((a,b)=>b.observations-a.observations||a.key.localeCompare(b.key));
 return {...base,groups,status:'AVAILABLE',excluded,...(verifiedOnly?{overlapExcluded,receiptExcluded}:{})};
}
