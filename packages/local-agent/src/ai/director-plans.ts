import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {AGENT_KEYS} from './agents';
import {directorPolicySchema,defaultDirectorPolicy,selectDirectorSpecialists} from './director-objectives';

const id=z.string().min(1).max(200);
export const directorScopeSchema=z.object({accountId:id}).strict();
export const directorSetSchema=directorScopeSchema.extend({expectedRevision:z.string().uuid().nullable(),policy:directorPolicySchema,confirmed:z.literal(true)}).strict();
export const directorCreateSchema=directorScopeSchema.extend({requestId:z.string().uuid(),expectedRevision:z.string().uuid(),listingIds:z.array(id).min(1).max(10).refine(v=>new Set(v).size===v.length,'anúncios duplicados'),days:z.number().int().min(1).max(365),automatic:z.boolean().default(false),confirmed:z.literal(true)}).strict();
export const directorPlanSchema=directorScopeSchema.extend({planId:z.string().uuid()}).strict();
export const directorStepSchema=directorPlanSchema.extend({stepId:z.string().uuid(),confirmed:z.literal(true)}).strict();
type Actor={userId:string;role:string;correlationId?:string;technicalExecutor?:'local_scheduler'};
type PlanRow={id:string;user_id:string;account_id:string;request_json:string;policy_revision:string;agents_json:string;days:number;status:'PENDING'|'COMPLETED'|'CANCELLED';created_at:string;updated_at:string;automatic:number;next_at:string|null;pause_reason:string|null};
type StepRow={id:string;position:number;listing_id:string;depends_on:string|null;status:'PENDING'|'COMPLETED';result_json:string|null;completed_at:string|null};
const stamp=()=>new Date().toISOString();
export function readDirectorPolicy(db:LocalDatabase,userId:string,accountId:string){
 const row=db.row<{revision:string;policy_json:string}>('SELECT revision,policy_json FROM director_policies WHERE user_id=? AND account_id=?',userId,accountId);
 return row?{revision:z.string().uuid().parse(row.revision),policy:directorPolicySchema.parse(JSON.parse(row.policy_json))}:{revision:null,policy:defaultDirectorPolicy()};
}
function scope(db:LocalDatabase,actor:Actor,accountId:string){
 if(!db.row('SELECT id FROM users WHERE id=? AND role=? AND is_active=1',actor.userId,actor.role))throw Error('usuário revogado');
 if(!db.row('SELECT a.id FROM accounts a JOIN marketplaces m ON m.id=a.marketplace AND m.enabled=1 WHERE a.id=? AND a.is_active=1 AND a.verified_by_user=1',accountId))throw Error('conta ativa e verificada necessária');
}
function audit(db:LocalDatabase,actor:Actor,accountId:string,action:string,entityId:string,details:unknown){
 db.db.prepare('INSERT INTO audit_log(at,actor_user_id,actor_role,action,entity,entity_id,account_id,result,after_json,correlation_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(stamp(),actor.technicalExecutor?null:actor.userId,actor.technicalExecutor?null:actor.role,action,'director',entityId,accountId,'OK',JSON.stringify({details,initiatorUserId:actor.userId,executor:actor.technicalExecutor??'authenticated_ipc'}),actor.correlationId??randomUUID());
}
export function setDirectorPolicy(db:LocalDatabase,actor:Actor,i:z.infer<typeof directorSetSchema>){
 return db.transaction(()=>{
  scope(db,actor,i.accountId);
  const before=readDirectorPolicy(db,actor.userId,i.accountId);
  if(before.revision!==i.expectedRevision)throw Error('revisão da política alterada; recarregue');
  const after={revision:randomUUID(),policy:i.policy};
  db.db.prepare('INSERT INTO director_policies(user_id,account_id,revision,policy_json,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,account_id) DO UPDATE SET revision=excluded.revision,policy_json=excluded.policy_json,updated_at=excluded.updated_at').run(actor.userId,i.accountId,after.revision,JSON.stringify(after.policy),stamp());
  audit(db,actor,i.accountId,'DIRECTOR_POLICY_SET',after.revision,{before,after});
  return after;
 });
}
function requirePlan(db:LocalDatabase,actor:Actor,accountId:string,planId:string){
 scope(db,actor,accountId);
 const p=db.row<PlanRow>('SELECT * FROM director_plans WHERE id=? AND user_id=? AND account_id=?',planId,actor.userId,accountId);
 if(!p)throw Error('plano próprio não encontrado nesta loja');
 return p;
}
// Read historical receipts independently; corrupted data cannot erase sibling evidence.
const receiptSchema=z.object({ok:z.literal(true),listingCount:z.literal(1),analyses:z.array(z.object({
 accountId:id,listingId:id,
 directorPriority:z.object({rank:z.number().int(),tier:z.enum(['PROTECT_MARGIN','PROTECT_STOCK','COLLECT_EVIDENCE','RECONCILE_FINANCE','REVIEW_RECOMMENDATIONS','NO_ACTION'])}).passthrough().optional(),
 recommendationRefs:z.array(z.object({id:id}).passthrough()).optional(),
 contextEvidence:z.object({snapshotId:z.string().nullable()}).passthrough().optional()
}).passthrough()).length(1)}).passthrough();
export function scopedReceipt(value:unknown,accountId:string,listingId:string){
 const checked=receiptSchema.safeParse(value);
 if(!checked.success||checked.data.analyses[0]!.accountId!==accountId||checked.data.analyses[0]!.listingId!==listingId)return null;
 return checked.data;
}
export function readReceipt(raw:string|null,finished:boolean,accountId:string,listingId:string):{receiptStatus:'MISSING'|'PENDING'|'INVALID'|'AVAILABLE';result?:z.infer<typeof receiptSchema>}{
 if(raw===null)return {receiptStatus:finished?'MISSING' as const:'PENDING' as const};
 if(!finished)return {receiptStatus:'INVALID' as const};
 try{const result=scopedReceipt(JSON.parse(raw),accountId,listingId);return result?{receiptStatus:'AVAILABLE' as const,result}:{receiptStatus:'INVALID' as const};}
 catch{return {receiptStatus:'INVALID' as const};}
}
/** A bounded, scoped diagnosis of the last mission slot. Never rewrites evidence. */
export function missionReceiptIssues(db:LocalDatabase,missionId:string,slot:string|null,userId:string,accountId:string){
 if(!slot)return [];
 const steps=db.rows<{plan_id:string;id:string;listing_id:string;result_json:string|null}>(`SELECT p.id plan_id,s.id,s.listing_id,s.result_json FROM autonomous_missions m JOIN autonomous_mission_batches b ON b.mission_id=m.id JOIN director_plans p ON p.id=b.plan_id AND p.user_id=m.user_id AND p.account_id=m.account_id JOIN director_plan_steps s ON s.plan_id=p.id WHERE m.id=? AND b.slot=? AND m.user_id=? AND m.account_id=? AND s.status='COMPLETED' ORDER BY p.id,s.position`,missionId,slot,userId,accountId);
 const issues=steps.flatMap(s=>{const state=readReceipt(s.result_json,true,accountId,s.listing_id).receiptStatus;return state==='AVAILABLE'?[]:[{planId:s.plan_id,stepId:s.id,listingId:s.listing_id,origin:'STEP' as const,state}];});
 const collections=db.rows<{plan_id:string;step_id:string;listing_id:string;result_json:string|null}>(`SELECT p.id plan_id,s.id step_id,s.listing_id,c.result_json FROM autonomous_missions m JOIN autonomous_mission_batches b ON b.mission_id=m.id JOIN director_plans p ON p.id=b.plan_id AND p.user_id=m.user_id AND p.account_id=m.account_id JOIN director_plan_steps s ON s.plan_id=p.id JOIN director_collections c ON c.plan_id=p.id AND c.step_id=s.id AND c.user_id=m.user_id AND c.account_id=m.account_id WHERE m.id=? AND b.slot=? AND m.user_id=? AND m.account_id=? AND c.status='RECONCILED' ORDER BY p.id,s.position`,missionId,slot,userId,accountId);
 return [...issues,...collections.flatMap(c=>{const state=readReceipt(c.result_json,true,accountId,c.listing_id).receiptStatus;return state==='AVAILABLE'?[]:[{planId:c.plan_id,stepId:c.step_id,listingId:c.listing_id,origin:'COLLECTION' as const,state}];})];
}
export function planMissionReceiptIssues(db:LocalDatabase,planId:string,userId:string,accountId:string){
 const batch=db.row<{mission_id:string;slot:string}>(`SELECT b.mission_id,b.slot FROM autonomous_mission_batches b JOIN autonomous_missions m ON m.id=b.mission_id WHERE b.plan_id=? AND m.user_id=? AND m.account_id=?`,planId,userId,accountId);
 return batch?missionReceiptIssues(db,batch.mission_id,batch.slot,userId,accountId):[];
}
function planView(db:LocalDatabase,p:PlanRow,includeResults=false){
 const steps=db.rows<StepRow>('SELECT * FROM director_plan_steps WHERE plan_id=? ORDER BY position',p.id).map(s=>({id:s.id,position:s.position,listingId:s.listing_id,dependsOn:s.depends_on,status:s.status,completedAt:s.completed_at,...(includeResults?readReceipt(s.result_json,s.status==='COMPLETED',p.account_id,s.listing_id):{result:undefined})}));
 const priorities=steps.flatMap(step=>{if(!('result' in step)||!step.result)return [];return step.result.analyses.flatMap(a=>a.directorPriority?[{...a.directorPriority,listingId:a.listingId,stepId:step.id}]:[]);}).sort((a,b)=>a.rank-b.rank||a.listingId.localeCompare(b.listingId));
 const collections=db.rows<{id:string;step_id:string;status:string;reason:string|null;created_at:string;finished_at:string|null;snapshot_id:string|null;result_json:string|null}>('SELECT id,step_id,status,reason,created_at,finished_at,snapshot_id,result_json FROM director_collections WHERE plan_id=? AND user_id=? AND account_id=? ORDER BY created_at,id',p.id,p.user_id,p.account_id).map(({result_json,...row})=>{
  const step=steps.find(s=>s.id===row.step_id);
  return {...row,...(includeResults?(step?readReceipt(result_json,row.status==='RECONCILED',p.account_id,step.listingId):{receiptStatus:'INVALID' as const,result:undefined}):{result:undefined})};
 });
 return {id:p.id,accountId:p.account_id,policyRevision:p.policy_revision,priorities,collections,days:p.days,agents:z.array(z.enum(AGENT_KEYS)).min(1).max(14).parse(JSON.parse(p.agents_json)),status:p.status,automatic:p.automatic===1,nextAt:p.next_at,pauseReason:p.pause_reason,createdAt:p.created_at,updatedAt:p.updated_at,mode:'RECOMMENDATION_ONLY' as const,steps};
}
export function listDirectorPlans(db:LocalDatabase,actor:Actor,accountId:string){
 scope(db,actor,accountId);
 return db.rows<PlanRow>('SELECT * FROM director_plans WHERE user_id=? AND account_id=? ORDER BY created_at DESC,id DESC LIMIT 20',actor.userId,accountId).map(p=>planView(db,p));
}
export function getDirectorPlan(db:LocalDatabase,actor:Actor,i:z.infer<typeof directorPlanSchema>){return planView(db,requirePlan(db,actor,i.accountId,i.planId),true);}
export function createDirectorPlan(db:LocalDatabase,actor:Actor,i:z.infer<typeof directorCreateSchema>){
 return db.transaction(()=>{
  scope(db,actor,i.accountId);
  const request=JSON.stringify([i.expectedRevision,i.listingIds,i.days,...(i.automatic?[true]:[])]);
  const prior=db.row<PlanRow>('SELECT * FROM director_plans WHERE user_id=? AND account_id=? AND request_id=?',actor.userId,i.accountId,i.requestId);
  if(prior){if(prior.request_json!==request)throw Error('identificador já usado com outro contexto');return planView(db,prior);}
  const config=readDirectorPolicy(db,actor.userId,i.accountId);
  if(!config.policy.enabled||config.revision!==i.expectedRevision)throw Error('política desativada ou revisada');
  if(i.automatic&&!config.policy.automatic)throw Error('agendamento automático não autorizado pela política');
  for(const listing of i.listingIds)if(!db.row("SELECT id FROM listings WHERE id=? AND account_id=? AND status<>'CLOSED'",listing,i.accountId))throw Error('anúncio indisponível ou fora da loja');
  const n=db.row<{n:number}>("SELECT COUNT(*) n FROM director_plans WHERE user_id=? AND account_id=? AND status='PENDING'",actor.userId,i.accountId)?.n??0;
  if(n>=20)throw Error('limite de planos pendentes atingido');
  const agents=selectDirectorSpecialists(config.policy),planId=randomUUID(),at=stamp();
  db.db.prepare("INSERT INTO director_plans(id,user_id,account_id,request_id,request_json,policy_revision,agents_json,days,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'PENDING',?,?)").run(planId,actor.userId,i.accountId,i.requestId,request,i.expectedRevision,JSON.stringify(agents),i.days,at,at);
  let dependsOn:string|null=null;
  for(const [position,listing] of i.listingIds.entries()){
   const stepId=randomUUID();
   db.db.prepare("INSERT INTO director_plan_steps(id,plan_id,position,listing_id,depends_on,status) VALUES(?,?,?,?,?,'PENDING')").run(stepId,planId,position,listing,dependsOn);
   dependsOn=stepId;
  }
  if(i.automatic)db.db.prepare('UPDATE director_plans SET automatic=1,next_at=? WHERE id=?').run(at,planId);
  audit(db,actor,i.accountId,'DIRECTOR_PLAN_CREATED',planId,{requestId:i.requestId,agents,steps:i.listingIds.length,policyRevision:i.expectedRevision});
  return planView(db,requirePlan(db,actor,i.accountId,planId));
 });
}
/** Synchronous SQLite-only work. The existing analysis engine, its reservations,
 * recommendations, step receipt and audit commit together. Crash rolls all back.
 * No external action or network call can be registered in this executor.
 */
export function executeDirectorStep(db:LocalDatabase,actor:Actor,i:z.infer<typeof directorStepSchema>,execute:(request:{accountId:string;listingId:string;days:number;agents:z.infer<typeof agentsSchema>})=>unknown){
 return db.transaction(()=>{
  const p=requirePlan(db,actor,i.accountId,i.planId);
  const step=db.row<StepRow>('SELECT * FROM director_plan_steps WHERE plan_id=? AND id=?',p.id,i.stepId);
  if(!step)throw Error('etapa não pertence ao plano');
  if(step.status==='COMPLETED')return {replayed:true,plan:planView(db,p,true)};
  if(p.status!=='PENDING')throw Error('plano encerrado');
  if(planMissionReceiptIssues(db,p.id,actor.userId,i.accountId).length)throw Error('recibo de missão indisponível; revisão necessária');
  if(db.row(`SELECT 1 FROM autonomous_mission_batches b JOIN autonomous_missions m ON m.id=b.mission_id WHERE b.plan_id=? AND (m.enabled=0 OR m.pause_reason IS NOT NULL OR m.user_id<>? OR m.account_id<>?)`,p.id,actor.userId,i.accountId))throw Error('missão suspensa ou fora do escopo');
  if(db.row(`SELECT 1 FROM autonomous_mission_batches b JOIN autonomous_mission_batches sibling ON sibling.mission_id=b.mission_id AND sibling.slot=b.slot JOIN director_plans q ON q.id=sibling.plan_id WHERE b.plan_id=? AND (q.pause_reason IS NOT NULL OR q.status='CANCELLED' OR EXISTS(SELECT 1 FROM director_collections c WHERE c.plan_id=q.id AND c.status='REVIEW'))`,p.id))throw Error('lote da missão requer revisão; não executar etapa isolada');
  const cfg=readDirectorPolicy(db,actor.userId,i.accountId);
  if(!cfg.policy.enabled||cfg.revision!==p.policy_revision)throw Error('política revisada; crie um plano novo');
  if(actor.technicalExecutor&&(p.automatic!==1||!cfg.policy.automatic||p.pause_reason!==null||!p.next_at||p.next_at>stamp()))throw Error('etapa automática indisponível');
  if(step.depends_on&&!db.row("SELECT id FROM director_plan_steps WHERE id=? AND plan_id=? AND status='COMPLETED'",step.depends_on,p.id))throw Error('dependência ainda pendente');
  if(!db.row("SELECT id FROM listings WHERE id=? AND account_id=? AND status<>'CLOSED'",step.listing_id,i.accountId))throw Error('anúncio indisponível');
  const agents=agentsSchema.parse(JSON.parse(p.agents_json));
  const result=execute({accountId:i.accountId,listingId:step.listing_id,days:p.days,agents});
  if(!scopedReceipt(result,i.accountId,step.listing_id))throw Error('análise local não confirmada ou fora do escopo');
  const at=stamp();
  db.db.prepare("UPDATE director_plan_steps SET status='COMPLETED',result_json=?,completed_at=? WHERE id=? AND status='PENDING'").run(JSON.stringify(result),at,step.id);
  const pending=db.row<{n:number}>("SELECT COUNT(*) n FROM director_plan_steps WHERE plan_id=? AND status='PENDING'",p.id)?.n??0;
  db.db.prepare('UPDATE director_plans SET status=?,updated_at=?,next_at=?,pause_reason=NULL WHERE id=?').run(pending?'PENDING':'COMPLETED',at,pending&&p.automatic===1?new Date(Date.parse(at)+60000).toISOString():null,p.id);
  audit(db,actor,i.accountId,'DIRECTOR_STEP_COMPLETED',step.id,{planId:p.id,executor:actor.technicalExecutor??'local_sqlite_analysis',initiatorUserId:actor.userId,mode:'RECOMMENDATION_ONLY'});
  return {replayed:false,plan:planView(db,requirePlan(db,actor,i.accountId,p.id),true)};
 });
}
const agentsSchema=z.array(z.enum(AGENT_KEYS)).min(1).max(14).refine(v=>new Set(v).size===v.length);
export function cancelDirectorPlan(db:LocalDatabase,actor:Actor,i:z.infer<typeof directorPlanSchema>){
 return db.transaction(()=>{
  const p=requirePlan(db,actor,i.accountId,i.planId);
  if(p.status==='PENDING'){
   db.db.prepare("UPDATE director_plans SET status='CANCELLED',updated_at=?,next_at=NULL WHERE id=?").run(stamp(),p.id);
   audit(db,actor,i.accountId,'DIRECTOR_PLAN_CANCELLED',p.id,{completedReceiptsPreserved:true});
  }
  return planView(db,requirePlan(db,actor,i.accountId,p.id));
 });
}
export function getDirectorPolicy(db:LocalDatabase,actor:Actor,accountId:string){scope(db,actor,accountId);return readDirectorPolicy(db,actor.userId,accountId);}

export type DirectorDue={id:string;user_id:string;account_id:string;step_id:string};
export function directorDue(db:LocalDatabase,now=stamp()){
 return db.rows<DirectorDue>(`SELECT p.id,p.user_id,p.account_id,s.id step_id
 FROM director_plans p JOIN director_plan_steps s ON s.plan_id=p.id
 WHERE p.status='PENDING' AND p.automatic=1 AND p.pause_reason IS NULL AND p.next_at<=?
 AND NOT EXISTS(SELECT 1 FROM autonomous_mission_batches b JOIN autonomous_missions m ON m.id=b.mission_id WHERE b.plan_id=p.id AND (m.enabled=0 OR m.pause_reason IS NOT NULL OR m.user_id<>p.user_id OR m.account_id<>p.account_id))
 AND NOT EXISTS(SELECT 1 FROM autonomous_mission_batches b JOIN autonomous_mission_batches sibling ON sibling.mission_id=b.mission_id AND sibling.slot=b.slot JOIN director_plans q ON q.id=sibling.plan_id WHERE b.plan_id=p.id AND (q.pause_reason IS NOT NULL OR q.status='CANCELLED' OR EXISTS(SELECT 1 FROM director_collections c WHERE c.plan_id=q.id AND c.status='REVIEW')))
 AND s.status='PENDING' AND (s.depends_on IS NULL OR EXISTS(SELECT 1 FROM director_plan_steps q WHERE q.id=s.depends_on AND q.plan_id=p.id AND q.status='COMPLETED'))
 ORDER BY p.next_at,p.id,s.position LIMIT 2`,now);
}
/** A failed or revoked scheduled operation is paused, never blindly retried. */
export function pauseDirectorDue(db:LocalDatabase,due:DirectorDue,reason:'OWNER_REVOKED'|'LOCAL_STEP_FAILED'){
 db.transaction(()=>{
  const changed=db.db.prepare("UPDATE director_plans SET pause_reason=?,updated_at=? WHERE id=? AND user_id=? AND account_id=? AND status='PENDING' AND automatic=1 AND pause_reason IS NULL AND EXISTS(SELECT 1 FROM director_plan_steps WHERE id=? AND plan_id=? AND status='PENDING')").run(reason,stamp(),due.id,due.user_id,due.account_id,due.step_id,due.id);
  if(Number(changed.changes)>0)db.db.prepare('INSERT INTO audit_log(at,action,entity,entity_id,account_id,result,after_json,correlation_id) VALUES(?,?,?,?,?,?,?,?)').run(stamp(),'DIRECTOR_SCHEDULE_PAUSED','director',due.id,due.account_id,'BLOCKED',JSON.stringify({reason,initiatorUserId:due.user_id,executor:'local_scheduler',stepId:due.step_id}),randomUUID());
 });
}
