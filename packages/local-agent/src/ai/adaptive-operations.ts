import {z} from 'zod';
import type {EvidenceSnapshot} from './evidence-review';
import type {Sample} from './reliability';

export const adaptiveOpsSchema=z.object({costOptimization:z.boolean(),qualityFloor:z.number().int().min(0).max(100),recovery:z.boolean(),degradationPoints:z.number().int().min(5).max(80),minimumSamples:z.number().int().min(3).max(100)}).strict();
export const defaultAdaptiveOps={costOptimization:false,qualityFloor:90,recovery:false,degradationPoints:20,minimumSamples:5};
export type AdaptiveOps=z.infer<typeof adaptiveOpsSchema>;
export function degradation(recent:Sample,prior:Sample,p:AdaptiveOps){
 const measure=(s:Sample)=>s.valid+s.invalid>=p.minimumSamples?s.valid/(s.valid+s.invalid):null;
 const a=measure(recent),b=measure(prior);
 const drop=a===null||b===null?null:Math.round((b-a)*10000)/100;
 return {recentQuality:a===null?null:a*100,baselineQuality:b===null?null:b*100,drop,status:drop===null?'INSUFFICIENT':drop>=p.degradationPoints?'DEGRADED':'NO_DROP'};
}
export function quotaProjection(limit:number,used:number,sevenDayTotal:number){
 const remaining=Math.max(0,limit-used),hourly=sevenDayTotal/168;
 return {limit,used,remaining,hourly,projected24h:hourly*24,hoursAtConstantRate:remaining===0?0:hourly>0?remaining/hourly:null,warning:remaining===0?'AT_LIMIT':hourly*24>=remaining?'WATCH':'NO_SIGNAL'};
}
export function chooseEconomical<T>(entries:T[],sample:(e:T)=>Sample,priority:(e:T)=>number,p:AdaptiveOps):T[]{
 if(!p.costOptimization)return entries;
 const eligible=(s:Sample)=>s.samples>=p.minimumSamples&&s.valid+s.invalid>=p.minimumSamples&&s.valid/(s.valid+s.invalid)*100>=p.qualityFloor&&s.successes/s.samples*100>=p.qualityFloor&&s.cost!==null;
 const scores=new Map(entries.map(x=>[x,sample(x)]));
 const groups=new Map<number,T[]>();
 for(const e of entries){if(!eligible(scores.get(e)!))continue;const k=priority(e);const a=groups.get(k)??[];a.push(e);groups.set(k,a);}
 for(const a of groups.values())a.sort((l,r)=>scores.get(l)!.cost!-scores.get(r)!.cost!);
 return entries.map(e=>eligible(scores.get(e)!)?groups.get(priority(e))!.shift()!:e);
}
export function evidenceConsensus(results:Array<{claims:Array<{snapshotId:string;metric:string;value:number}>}>,snapshots:EvidenceSnapshot[]){
 const map=new Map<string,Map<number,Set<number>>>();
 results.forEach((r,i)=>r.claims.forEach(c=>{const key=JSON.stringify([c.snapshotId,c.metric]);const votes=map.get(key)??new Map<number,Set<number>>();const values=votes.get(i)??new Set<number>();values.add(c.value);votes.set(i,values);map.set(key,votes);}));
 return [...map].map(([key,votes])=>{
  const [snapshotId,metric]=JSON.parse(key) as [string,string];
  const s=snapshots.find(s=>s.id===snapshotId),observed=s&&Object.hasOwn(s.metrics,metric)?s.metrics[metric]:undefined;
  const supported=[...votes.values()].filter(v=>observed!==undefined&&v.size===1&&v.has(observed)).length;
  const contradicted=[...votes.values()].filter(v=>observed!==undefined&&(v.size!==1||!v.has(observed))).length;
  return {snapshotId,metric,observed:observed??null,supported,contradicted,respondents:votes.size,status:observed===undefined?'UNVERIFIABLE':supported>=2&&!contradicted?'CORROBORATED':supported>0?'SUPPORTED_WITH_DIVERGENCE':'CONTRADICTED'};
 });
}
export type CommercialObservation={agent:string;source:string;success:boolean;baseline:Record<string,number>;after:Record<string,number>};
export function commercialLearning(rows:CommercialObservation[],minimumObservations=3){
 const groups=new Map<string,{agent:string;source:string;metric:string;count:number;successes:number;sumDelta:number}>();
 for(const row of rows)for(const [metric,before] of Object.entries(row.baseline)){
  if(!Object.hasOwn(row.after,metric))continue;const after=row.after[metric]!;
  if(!Number.isFinite(before)||!Number.isFinite(after)||!Number.isFinite(after-before))continue;
  const key=JSON.stringify([row.agent,row.source,metric]),g=groups.get(key)??{agent:row.agent,source:row.source,metric,count:0,successes:0,sumDelta:0};
  g.count++;g.successes+=Number(row.success);g.sumDelta+=after-before;groups.set(key,g);
 }
 return [...groups.values()].filter(g=>Number.isFinite(g.sumDelta)).map(({sumDelta,...g})=>({...g,meanDelta:sumDelta/g.count,successRate:g.successes/g.count,status:g.count>=minimumObservations?'OBSERVED_PATTERN':'INSUFFICIENT',causal:false})).sort((a,b)=>b.count-a.count);
}
