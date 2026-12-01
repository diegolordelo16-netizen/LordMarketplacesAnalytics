import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
const shift=(s:string,n:number)=>new Date(Date.parse(s+'T00:00:00Z')+n*day).toISOString().slice(0,10);
export const sharePolicySchema=z.object({enabled:z.boolean(),depth:z.number().int().min(3).max(50),days:z.number().int().min(1).max(90),minSamples:z.number().int().min(1).max(100),minDistinctDays:z.number().int().min(1).max(90),maxSamples:z.number().int().min(1).max(100),minChangePp:z.number().finite().min(0).max(100)}).strict().refine(p=>p.minSamples<=p.maxSamples&&p.minDistinctDays<=Math.min(p.days,p.maxSamples),'limites de amostragem incompatíveis');
export type SharePolicy=z.infer<typeof sharePolicySchema>;
export const defaultShare=():SharePolicy=>({enabled:false,depth:20,days:7,minSamples:3,minDistinctDays:2,maxSamples:30,minChangePp:5});
export const shareKey=(accountId:string)=>'lord_control:share_of_search:'+JSON.stringify(accountId);
const ids=z.array(z.string().min(1).max(200)).min(1).max(100);
export const shareStudySchema=z.object({term:z.string().trim().min(2).max(200),end:date,method:z.string().trim().min(5).max(500),scope:z.string().trim().min(5).max(500),reference:z.string().trim().min(5).max(400),previousIds:ids,currentIds:ids,comparableConfirmed:z.literal(true),ownershipConfirmed:z.literal(true)}).strict().refine(s=>new Set([...s.previousIds,...s.currentIds]).size===s.previousIds.length+s.currentIds.length,'amostra duplicada');
export type ShareStudy=z.infer<typeof shareStudySchema>;
const studyRecord=z.object({revision:z.string().uuid(),study:shareStudySchema.nullable(),updatedAt:z.string().datetime(),updatedBy:z.string().min(1)}).strict();
export function readShare(db:LocalDatabase,accountId:string){
 const p=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',shareKey(accountId));
 const s=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',shareKey(accountId)+':study');
 return {config:p?z.object({revision:z.string().uuid(),policy:sharePolicySchema}).strict().parse(JSON.parse(p.value_json)):{revision:null,policy:defaultShare()},evidence:s?studyRecord.parse(JSON.parse(s.value_json)):{revision:null,study:null,updatedAt:null,updatedBy:null}};
}
export function shareWindows(end:string,p:SharePolicy,now=new Date()){
 if(!date.safeParse(end).success||end>now.toISOString().slice(0,10))throw Error('fim UTC inválido ou futuro');
 return {previousStart:shift(end,-2*p.days),currentStart:shift(end,-p.days),end};
}
type Snapshot={id:string;term:string;marketplace:string;captured_at:string;results_count:number|null};
type Slot={snapshot_id:string;position:number;external_id:string|null;is_own:number|null;is_sponsored:number|null};
export function measureShareSnapshot(s:Snapshot,slots:Slot[],depth:number){
 const chosen=slots.filter(x=>x.position>=1&&x.position<=depth).sort((a,b)=>a.position-b.position);
 if(s.results_count===null||!Number.isSafeInteger(s.results_count)||s.results_count<depth||chosen.length!==depth||chosen.some((r,i)=>r.position!==i+1||!r.external_id?.trim()||!(r.is_own===0||r.is_own===1)||!(r.is_sponsored===0||r.is_sponsored===1)))return null;
 const weight=(position:number)=>1/Math.log2(position+1),totalWeight=chosen.reduce((a,r)=>a+weight(r.position),0),own=chosen.filter(r=>r.is_own===1),organic=chosen.filter(r=>r.is_sponsored===0),paid=chosen.filter(r=>r.is_sponsored===1);
 return {id:s.id,capturedAt:s.captured_at,ownSlots:own.length,totalSlots:depth,weightedSharePct:own.reduce((a,r)=>a+weight(r.position),0)/totalWeight*100,top3:own.some(r=>r.position<=3),top10:own.some(r=>r.position<=Math.min(depth,10)),bestPosition:own[0]?.position??null,organicSlots:organic.length,ownOrganicSlots:organic.filter(r=>r.is_own===1).length,paidSlots:paid.length,ownPaidSlots:paid.filter(r=>r.is_own===1).length,thirdPartyIds:[...new Set(chosen.filter(r=>r.is_own===0).map(r=>r.external_id!))]};
}
type Sample=NonNullable<ReturnType<typeof measureShareSnapshot>>;
export function summarizeShare(samples:Sample[],p:SharePolicy){
 const distinctDays=new Set(samples.map(s=>s.capturedAt.slice(0,10))).size,eligible=samples.length>=p.minSamples&&distinctDays>=p.minDistinctDays;
 const sum=(k:'ownSlots'|'totalSlots'|'organicSlots'|'ownOrganicSlots'|'paidSlots'|'ownPaidSlots')=>samples.reduce((a,s)=>a+s[k],0);
 const ratio=(a:number,b:number)=>eligible&&b>0?a/b*100:null;
 const rivals=new Map<string,number>();
 for(const s of samples)for(const id of s.thirdPartyIds)rivals.set(id,(rivals.get(id)??0)+1);
 return {sampleCount:samples.length,distinctDays,eligible,ownSlots:sum('ownSlots'),totalSlots:sum('totalSlots'),organicSlots:sum('organicSlots'),paidSlots:sum('paidSlots'),ownSlotSharePct:ratio(sum('ownSlots'),sum('totalSlots')),weightedSharePct:eligible?samples.reduce((a,s)=>a+s.weightedSharePct,0)/samples.length:null,top3PresencePct:ratio(samples.filter(s=>s.top3).length,samples.length),top10PresencePct:ratio(samples.filter(s=>s.top10).length,samples.length),ownOrganicSharePct:ratio(sum('ownOrganicSlots'),sum('organicSlots')),ownPaidSharePct:ratio(sum('ownPaidSlots'),sum('paidSlots')),thirdPartyListings:eligible?[...rivals.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,20).map(([externalId,presences])=>({externalId,presences,presencePct:presences/samples.length*100})):[]};
}
export function shareComparison(previous:ReturnType<typeof summarizeShare>,current:ReturnType<typeof summarizeShare>,p:SharePolicy){
 const delta=previous.weightedSharePct!==null&&current.weightedSharePct!==null?current.weightedSharePct-previous.weightedSharePct:null;
 return {weightedDeltaPp:delta,slotDeltaPp:previous.ownSlotSharePct!==null&&current.ownSlotSharePct!==null?current.ownSlotSharePct-previous.ownSlotSharePct:null,status:delta===null?'INSUFFICIENT_EVIDENCE':delta>0&&delta>=p.minChangePp?'VISIBILITY_GAIN':delta<0&&-delta>=p.minChangePp?'VISIBILITY_LOSS':'BELOW_THRESHOLD',causalProof:false,marketShare:false};
}
export function shareSamples(db:LocalDatabase,accountId:string,marketplace:string,term:string,w:ReturnType<typeof shareWindows>,offset:number,limit:number){
 const rows=db.rows<Snapshot>('SELECT id,term,marketplace,captured_at,results_count FROM search_snapshots WHERE account_id=? AND marketplace=? AND term=? AND captured_at>=? AND captured_at<? ORDER BY captured_at DESC,id DESC LIMIT ? OFFSET ?',accountId,marketplace,term,w.previousStart+'T00:00:00.000Z',w.end+'T00:00:00.000Z',limit+1,offset);
 return {rows:rows.slice(0,limit),hasMore:rows.length>limit};
}
export function evaluateShare(db:LocalDatabase,accountId:string,marketplace:string,p:SharePolicy,s:ShareStudy,now=new Date()){
 const w=shareWindows(s.end,p,now);
 if(s.previousIds.length>p.maxSamples||s.currentIds.length>p.maxSamples)throw Error('amostras acima do limite');
 const selected=[...s.previousIds,...s.currentIds],marks=selected.map(()=>'?').join(',');
 const raw=db.rows<Snapshot>(`SELECT id,term,marketplace,captured_at,results_count FROM search_snapshots WHERE account_id=? AND marketplace=? AND id IN (${marks})`,accountId,marketplace,...selected);
 if(raw.length!==selected.length)throw Error('captura ausente ou de outra conta/canal');
 const map=new Map(raw.map(r=>[r.id,r])),times=new Set<string>();
 for(const [list,from,to] of [[s.previousIds,w.previousStart,w.currentStart],[s.currentIds,w.currentStart,w.end]] as const){
  for(const id of list){
   const r=map.get(id)!;
   if(r.term!==s.term||r.captured_at<from+'T00:00:00.000Z'||r.captured_at>=to+'T00:00:00.000Z'||!Number.isFinite(Date.parse(r.captured_at)))throw Error('captura fora do termo ou janela');
   const stamp=new Date(r.captured_at).toISOString();
   if(times.has(stamp))throw Error('capturas com mesmo horário; possível repetição');times.add(stamp);
  }
 }
 const slots=db.rows<Slot>(`SELECT r.snapshot_id,r.position,r.external_id,r.is_own,r.is_sponsored FROM search_results r JOIN search_snapshots s ON s.id=r.snapshot_id WHERE s.account_id=? AND s.marketplace=? AND r.snapshot_id IN (${marks}) AND r.position BETWEEN 1 AND ? ORDER BY r.snapshot_id,r.position LIMIT 10001`,accountId,marketplace,...selected,p.depth);
 if(slots.length>10000)throw Error('mais de 10000 posições; revise amostra');
 const grouped=new Map<string,Slot[]>();for(const r of slots){const g=grouped.get(r.snapshot_id)??[];g.push(r);grouped.set(r.snapshot_id,g);}
 const measured=(list:string[])=>list.map(id=>({id,sample:measureShareSnapshot(map.get(id)!,grouped.get(id)??[],p.depth)}));
 const a=measured(s.previousIds),b=measured(s.currentIds);
 const summarize=(rows:typeof a)=>summarizeShare(rows.flatMap(r=>r.sample?[r.sample]:[]),p);
 const previous=summarize(a),current=summarize(b),comparison=shareComparison(previous,current,p);
 return {windows:w,depth:p.depth,previous,current,...comparison,previousRejectedIds:a.filter(r=>!r.sample).map(r=>r.id),currentRejectedIds:b.filter(r=>!r.sample).map(r=>r.id),evidence:{previous:a.map(r=>({id:r.id,valid:!!r.sample})),current:b.map(r=>({id:r.id,valid:!!r.sample}))},methodology:'F_USER_INPUT',remoteWritesEnabled:false};
}
