import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {repeatPurchaseInputSchema,repeatPurchaseMetadata,observedBuyerDays} from './repeat-purchase';
const day=86400000;
const monthIndex=(d:string)=>Number(d.slice(0,4))*12+Number(d.slice(5,7))-1;
const monthStart=(m:number)=>String(Math.floor(m/12)).padStart(4,'0')+'-'+String(m%12+1).padStart(2,'0')+'-01';
const monthOfDay=(d:number)=>monthIndex(new Date(d*day).toISOString().slice(0,10));
export const cohortPolicySchema=z.object({enabled:z.boolean(),maxHistoryDays:z.number().int().min(31).max(730),minLookbackDays:z.number().int().min(1).max(365),followupMonths:z.number().int().min(1).max(12),minCohortCustomers:z.number().int().min(5).max(1000),maxOrders:z.number().int().min(5).max(1000)}).strict().refine(p=>p.minLookbackDays+28<=p.maxHistoryDays&&p.minCohortCustomers<=p.maxOrders,'limites incompatíveis');
export type CohortPolicy=z.infer<typeof cohortPolicySchema>;
export const defaultCohort=():CohortPolicy=>({enabled:false,maxHistoryDays:365,minLookbackDays:30,followupMonths:6,minCohortCustomers:20,maxOrders:1000});
export const cohortKey=(accountId:string)=>'lord_control:cohort_analysis:'+JSON.stringify(accountId);
export function readCohort(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',cohortKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:cohortPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultCohort()};
}
export const cohortInputSchema=repeatPurchaseInputSchema.refine(i=>i.entryFrom.endsWith('-01')&&i.entryTo.endsWith('-01')&&monthIndex(i.entryTo)-monthIndex(i.entryFrom)<=24,'entrada deve conter meses civis UTC completos, até 24');
export type CohortInput=z.infer<typeof cohortInputSchema>;
export const cohortMetadata=repeatPurchaseMetadata;
export function evaluateCohorts(i:CohortInput,p:CohortPolicy){
 if(!p.enabled)throw Error('coortes desativadas');
 if((Date.parse(i.to)-Date.parse(i.from))/day>p.maxHistoryDays||(Date.parse(i.entryFrom)-Date.parse(i.from))/day<p.minLookbackDays||i.orders.length>p.maxOrders)throw Error('histórico, lookback ou volume fora dos limites');
 const start=monthIndex(i.entryFrom),end=monthIndex(i.entryTo),cutoff=i.to;
 const cohorts=new Map<number,{size:number;active:number[]}>();
 for(let m=start;m<end;m++)cohorts.set(m,{size:0,active:Array.from({length:p.followupMonths+1},()=>0)});
 const buyers=observedBuyerDays(i);
 for(const days of buyers){
  const first=monthOfDay(days[0]!),c=cohorts.get(first);if(!c)continue;
  c.size++;
  for(const m of new Set(days.map(monthOfDay))){
   const k=m-first;if(k>=0&&k<=p.followupMonths)c.active[k]=(c.active[k]??0)+1;
  }
 }
 const rows=[...cohorts].map(([m,c])=>{
  const available=c.size>=p.minCohortCustomers;
  return {cohortMonth:monthStart(m).slice(0,7),cohortSize:available?c.size:null,status:available?'AVAILABLE':c.size===0?'NO_OBSERVED_ENTRIES':'INSUFFICIENT_COHORT',cells:c.active.map((active,k)=>{
   const complete=monthStart(m+k+1)<=cutoff;
   const status=!complete?'CENSORED':!available?'INSUFFICIENT_COHORT':'AVAILABLE';
   return {monthOffset:k,month:monthStart(m+k).slice(0,7),status,activeCustomers:status==='AVAILABLE'?active:null,retentionPct:status==='AVAILABLE'?active/c.size*100:null};
  })};
 });
 return {rows,eligibleCohorts:rows.filter(r=>r.status==='AVAILABLE').length,observedOrders:i.orders.length,observedCustomers:buyers.length,followupMonths:p.followupMonths,source:'F_USER_INPUT',firstLifetimePurchaseVerified:false,completenessVerifiedExternally:false,retentionIsCumulative:false,causalProof:false,remoteWritesEnabled:false};
}
export function cohortReport(db:LocalDatabase,accountId:string,i:CohortInput,p:CohortPolicy,now=new Date()){
 if(i.to>now.toISOString().slice(0,10))throw Error('janela futura');
 const account=db.row<{id:string;marketplace:string}>('SELECT id,marketplace FROM accounts WHERE id=?',accountId);
 if(!account)throw Error('conta não encontrada');
 return {accountId,marketplace:account.marketplace,metadata:cohortMetadata(i),...evaluateCohorts(i,p)};
}
