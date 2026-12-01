import {z} from 'zod';
import {validateEvidence,type EvidenceSnapshot} from './evidence-review';

export const scoringSchema=z.object({enabled:z.boolean(),quality:z.number().int().min(0).max(100),cost:z.number().int().min(0).max(100),speed:z.number().int().min(0).max(100)}).strict().refine(x=>x.quality+x.cost+x.speed===100,'pesos devem somar 100');
export const defaultScoring={enabled:false,quality:60,cost:20,speed:20};
export type Scoring=z.infer<typeof scoringSchema>;
export type Sample={samples:number;successes:number;valid:number;invalid:number;latency:number|null;cost:number|null};
export function reliability(s:Sample,minimum:number,p:Scoring){
 const evaluated=s.valid+s.invalid;
 if(s.samples<minimum||evaluated<minimum||s.latency===null||s.cost===null)return null;
 const quality=s.valid/evaluated;
 const availability=s.successes/s.samples;
 const speed=1/(1+Math.max(0,s.latency)/2000);
 const cost=1/(1+Math.max(0,s.cost)/0.001);
 return Math.round(100*availability*(quality*p.quality+cost*p.cost+speed*p.speed)/10000*10000)/100;
}
export const syntheticCases={
 arithmetic:{prompt:'Calcule 17 + 25. Responda apenas com o número inteiro.',expected:'42'},
 extraction:{prompt:'No registro sintético {"orders":12,"returns":2}, retorne apenas o valor de orders.',expected:'12'},
 missing:{prompt:'No registro sintético {"orders":12}, revenue está ausente. Responda apenas UNKNOWN.',expected:'UNKNOWN'}
} as const;
export const benchmarkSchema=z.enum(['arithmetic','extraction','missing','vision']);
export type Benchmark=z.infer<typeof benchmarkSchema>;
export function benchmarkQuality(task:Benchmark,text:string){return text.trim()===(task==='vision'?'TABLE':syntheticCases[task].expected)?'VALID':'INVALID';}
export function evidenceQuality(text:string,snapshots:EvidenceSnapshot[]){
 const status=validateEvidence(text,snapshots).status;
 return status==='CLAIMS_MATCH'?'VALID':status==='NO_CLAIMS'?'NOT_EVALUATED':'INVALID';
}
export const detailSchema=z.object({note:z.string().trim().max(500).default(''),snapshotId:z.string().min(1).max(256).optional(),metric:z.string().min(1).max(200).optional(),expectedValue:z.number().finite().optional()}).strict().superRefine((v,ctx)=>{
 const n=[v.snapshotId,v.metric,v.expectedValue].filter(x=>x!==undefined).length;
 if(n!==0&&n!==3)ctx.addIssue({code:'custom',message:'informe snapshot, métrica e valor juntos'});
});
export type CorrectionDetail=z.infer<typeof detailSchema>;
export function verifiedCorrection(d:CorrectionDetail,snapshots:EvidenceSnapshot[]){
 if(d.snapshotId===undefined)return false;
 const s=snapshots.find(s=>s.id===d.snapshotId);
 return !!s&&d.metric!==undefined&&Object.hasOwn(s.metrics,d.metric)&&s.metrics[d.metric]===d.expectedValue;
}
export function comparisonAgreement(results:Array<{claims:Array<{snapshotId:string;metric:string;value:number}>}>){
 const map=new Map<string,{values:Set<number>;sources:Set<number>}>();
 results.forEach((r,i)=>r.claims.forEach(c=>{const key=JSON.stringify([c.snapshotId,c.metric]);const v=map.get(key)??{values:new Set<number>(),sources:new Set<number>()};v.values.add(c.value);v.sources.add(i);map.set(key,v);}));
 return [...map].filter(([,v])=>v.sources.size>=2).map(([key,v])=>{const [snapshotId,metric]=JSON.parse(key) as [string,string];return {snapshotId,metric,models:v.sources.size,status:v.values.size===1?'AGREE':'DIVERGE'};});
}
