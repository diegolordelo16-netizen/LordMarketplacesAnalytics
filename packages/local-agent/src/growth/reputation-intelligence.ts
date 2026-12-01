import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
export const reputationMetrics=['complaints','sellerCancellations','lateDispatch','responseWithinSla','rating'] as const;
type Metric=typeof reputationMetrics[number];
const count=z.number().int().min(0).max(1000000000);
const rule=(max:number)=>z.object({enabled:z.boolean(),minSample:count.min(1),critical:z.number().finite().min(max===5?1:0).max(max),minDeterioration:z.number().finite().min(0).max(max===5?4:100)}).strict();
export const reputationPolicySchema=z.object({enabled:z.boolean(),maxDays:z.number().int().min(1).max(90),rules:z.object({complaints:rule(100),sellerCancellations:rule(100),lateDispatch:rule(100),responseWithinSla:rule(100),rating:rule(5)}).strict()}).strict();
export type ReputationPolicy=z.infer<typeof reputationPolicySchema>;
export const defaultReputation=():ReputationPolicy=>({enabled:false,maxDays:30,rules:{complaints:{enabled:true,minSample:30,critical:5,minDeterioration:2},sellerCancellations:{enabled:true,minSample:30,critical:3,minDeterioration:1},lateDispatch:{enabled:true,minSample:30,critical:5,minDeterioration:2},responseWithinSla:{enabled:true,minSample:20,critical:90,minDeterioration:5},rating:{enabled:true,minSample:10,critical:4,minDeterioration:0.3}}});
export const reputationKey=(accountId:string)=>'lord_control:reputation_intelligence:'+JSON.stringify(accountId);
export function readReputation(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',reputationKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:reputationPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultReputation()};
}
const ratio=z.object({numerator:count,denominator:count}).strict().refine(x=>x.numerator<=x.denominator,'numerador maior que denominador');
const rating=z.object({numerator:z.number().int().min(0).max(5000000000),denominator:count}).strict().refine(x=>x.numerator>=x.denominator&&x.numerator<=5*x.denominator,'soma de estrelas incompatível');
const window=z.object({from:date,to:date,reference:z.string().trim().min(5).max(400),metrics:z.object({complaints:ratio.optional(),sellerCancellations:ratio.optional(),lateDispatch:ratio.optional(),responseWithinSla:ratio.optional(),rating:rating.optional()}).strict()}).strict();
export const reputationInputSchema=z.object({scope:z.string().trim().min(5).max(400),method:z.string().trim().min(5).max(400),slaHours:z.number().finite().positive().max(720).optional(),previous:window,current:window,comparableConfirmed:z.literal(true),completeAggregatesConfirmed:z.literal(true)}).strict().superRefine((i,c)=>{
 const a=(Date.parse(i.previous.to)-Date.parse(i.previous.from))/day,b=(Date.parse(i.current.to)-Date.parse(i.current.from))/day;
 if(a<1||a>90||a!==b||i.previous.to!==i.current.from)c.addIssue({code:'custom',message:'janelas consecutivas, iguais, de 1–90 dias, fim exclusivo'});
 if((i.previous.metrics.responseWithinSla||i.current.metrics.responseWithinSla)&&i.slaHours===undefined)c.addIssue({code:'custom',message:'declare SLA comum em horas'});
 if(!reputationMetrics.some(k=>i.previous.metrics[k]||i.current.metrics[k]))c.addIssue({code:'custom',message:'informe ao menos um indicador'});
});
export type ReputationInput=z.infer<typeof reputationInputSchema>;
export function evaluateReputation(i:ReputationInput,p:ReputationPolicy){
 if(!p.enabled)throw Error('reputação desativada');
 if((Date.parse(i.current.to)-Date.parse(i.current.from))/day>p.maxDays)throw Error('janela acima do limite');
 const rows=reputationMetrics.map(metric=>{
  const r=p.rules[metric],higher=metric==='rating'||metric==='responseWithinSla',scale=metric==='rating'?1:100;
  const prev=i.previous.metrics[metric],curr=i.current.metrics[metric];
  const val=(x:{numerator:number;denominator:number}|undefined)=>r.enabled&&x&&x.denominator>=r.minSample?scale*x.numerator/x.denominator:null;
  const previous=val(prev),current=val(curr),delta=previous!==null&&current!==null?current-previous:null;
  const worsening=delta!==null&&(higher?-delta:delta)>0&&(higher?-delta:delta)>=r.minDeterioration-1e-9;
  const critical=current!==null&&(higher?current<=r.critical:current>=r.critical);
  const status=!r.enabled?'DISABLED':current===null?'INSUFFICIENT_CURRENT':critical?'CRITICAL':previous===null?'INSUFFICIENT_PREVIOUS':worsening?'DETERIORATION':'WITHIN_LIMITS';
  return {metric,unit:metric==='rating'?'STARS':'PERCENT',previousEvidence:prev??null,currentEvidence:curr??null,previous,current,delta,worsening,critical,status,rule:r};
 });
 return {rows,criticalCount:rows.filter(x=>x.critical).length,deteriorationCount:rows.filter(x=>x.worsening).length,comparableCount:rows.filter(x=>x.delta!==null).length,source:'F_USER_INPUT',platformThresholdsVerified:false,causalProof:false,remoteWritesEnabled:false};
}
export function reputationReport(db:LocalDatabase,accountId:string,i:ReputationInput,p:ReputationPolicy,now=new Date()){
 if(i.current.to>now.toISOString().slice(0,10))throw Error('janela futura');
 const account=db.row<{id:string;marketplace:string}>('SELECT id,marketplace FROM accounts WHERE id=?',accountId);
 if(!account)throw Error('conta não encontrada');
 return {accountId,marketplace:account.marketplace,previousWindow:{from:i.previous.from,to:i.previous.to,reference:i.previous.reference},currentWindow:{from:i.current.from,to:i.current.to,reference:i.current.reference},scope:i.scope,method:i.method,slaHours:i.slaHours??null,...evaluateReputation(i,p)};
}
