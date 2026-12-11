import {missionModelUsage,AUTONOMOUS_LOCAL_DAILY_LIMIT} from './autonomous-model-budget';
import {saveSkillSchema,deleteSkillSchema,listCustomSkills,updateCustomSkill} from './autonomous-skills';
import {recallContext} from './autonomous-recall';
import {reviewCollection,queueCollection,type CollectionRow} from './director-collections';
import {rememberSchema,forgetSchema,readAutonomousContext,updateAutonomousContext,missionOpportunities,missionLessons,missionAlertHistory,missionEngineeringBriefs,autonomousSkills} from './autonomous-insights';
import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {getDirectorPolicy,createDirectorPlan,cancelDirectorPlan,missionReceiptIssues,getDirectorPlan} from './director-plans';
import {missionSchema,previewMission,approvedMissionRequests,adaptiveListingOrder} from './autonomous-missions';

type Actor=Parameters<typeof getDirectorPolicy>[1];
const account=z.string().min(1).max(200);
const uuid=z.string().uuid();
const preferencesSchema=z.object({name:z.string().trim().min(1).max(40).regex(/^[\p{L}\p{N} -]+$/u),tone:z.enum(['DIRECT','DETAILED','EXECUTIVE']),focus:z.enum(['PROFIT','STOCK','CONVERSION','GROWTH'])}).strict();
const defaultPreferences={name:'Jarvis',tone:'EXECUTIVE',focus:'PROFIT'} as const;
const createSchema=missionSchema.omit({ownerId:true,accountId:true,enabled:true}).extend({listingIds:z.array(account).min(1).max(20).refine(v=>new Set(v).size===v.length)}).strict();
export const autonomousUpdateSchema=z.discriminatedUnion('action',[
 rememberSchema,forgetSchema,saveSkillSchema,deleteSkillSchema,
 z.object({action:z.literal('APPROVE_SUGGESTION'),accountId:account,suggestionId:z.enum(['SUGGEST_STOCK','SUGGEST_MARGIN','SUGGEST_EVIDENCE','SUGGEST_ROUTE_REVIEW','SUGGEST_RECEIPT_REVIEW']),fingerprint:z.string().regex(/^[a-f0-9]{64}$/),skillId:uuid,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal('PROFILE'),accountId:account,expectedRevision:uuid.nullable(),preferences:preferencesSchema,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal('RESET_PROFILE'),accountId:account,expectedRevision:uuid,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal('CREATE'),accountId:account,mission:createSchema,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal('STOP'),accountId:account,missionId:uuid,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal('RECOVER_BROWSER'),accountId:account,missionId:uuid,confirmed:z.literal(true)}).strict(),
]);
type Row={id:string;user_id:string;account_id:string;definition_json:string;enabled:number;next_at:string;last_slot:string|null;pause_reason:string|null;created_at:string;updated_at:string};
const stamp=()=>new Date().toISOString();
export function missionBrowserRequested(db:LocalDatabase,id:string){const row=db.row<{definition_json:string}>('SELECT definition_json FROM autonomous_missions WHERE id=?',id);return !!row&&missionSchema.parse(JSON.parse(row.definition_json)).browserRead===true;}
function collectionRows(db:LocalDatabase,row:Row){return db.rows<CollectionRow>(`SELECT c.* FROM autonomous_mission_batches b JOIN director_collections c ON c.plan_id=b.plan_id AND c.user_id=? AND c.account_id=? WHERE b.mission_id=? AND b.slot=? ORDER BY c.created_at,c.id`,row.user_id,row.account_id,row.id,row.last_slot);}
function stopCollections(db:LocalDatabase,row:Row){for(const c of collectionRows(db,row))if(c.status==='QUEUED'||c.status==='CLAIMED')reviewCollection(db,null,c,'MISSION_STOPPED_OR_PAUSED');}
function audit(db:LocalDatabase,actor:Actor,accountId:string,id:string,action:string,details:unknown){
 db.db.prepare('INSERT INTO audit_log(at,actor_user_id,actor_role,action,entity,entity_id,account_id,result,after_json,correlation_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(stamp(),actor.technicalExecutor?null:actor.userId,actor.technicalExecutor?null:actor.role,action,'autonomous',id,accountId,'OK',JSON.stringify({details,initiatorUserId:actor.userId,executor:actor.technicalExecutor??'authenticated_ipc'}),actor.correlationId??randomUUID());
}
function batches(db:LocalDatabase,row:Row){
 return db.rows<{planId:string;status:string;pauseReason:string|null;steps:number;completed:number}>(`SELECT b.plan_id planId,p.status,p.pause_reason pauseReason,
 (SELECT COUNT(*) FROM director_plan_steps s WHERE s.plan_id=p.id) steps,
 (SELECT COUNT(*) FROM director_plan_steps s WHERE s.plan_id=p.id AND s.status='COMPLETED') completed
 FROM autonomous_mission_batches b JOIN director_plans p ON p.id=b.plan_id
 WHERE b.mission_id=? AND p.user_id=? AND p.account_id=? AND b.slot=? ORDER BY b.plan_id`,row.id,row.user_id,row.account_id,row.last_slot);
}
function profile(db:LocalDatabase,actor:Actor,accountId:string){
 const row=db.row<{revision:string;preferences_json:string}>('SELECT revision,preferences_json FROM autonomous_profiles WHERE user_id=? AND account_id=?',actor.userId,accountId);
 return row?{revision:row.revision,preferences:preferencesSchema.parse(JSON.parse(row.preferences_json))}:{revision:null,preferences:defaultPreferences};
}
/** Recall scoped user context as review constraints, not executable instructions.
 * Free-form text never leaves this service or enters persisted recommendation receipts.
 * A declared constraint conservatively requires human review of the final action. */
export function missionDecisionContext(db:LocalDatabase,actor:Actor,accountId:string,planId:string){
 const row=db.row<{id:string;definition_json:string}>(`SELECT m.id,m.definition_json FROM autonomous_mission_batches b JOIN autonomous_missions m ON m.id=b.mission_id WHERE b.plan_id=? AND m.user_id=? AND m.account_id=?`,planId,actor.userId,accountId);
 if(!row)return null;
 const m=missionSchema.parse(JSON.parse(row.definition_json));
 const notes=readAutonomousContext(db,actor,accountId);
 const recalled=recallContext(notes,m.title);
 return {missionId:row.id,focus:profile(db,actor,accountId).preferences.focus,relatedNotes:recalled.map(n=>({id:n.id,revision:n.revision,category:n.category})),requiresConstraintReview:notes.some(n=>n.category==='CONSTRAINT')};
}
/** Deterministic proposal, bound to the latest scoped review receipts.
 * No source code, autonomous activation, or unverified commercial claim. */
export function missionSuggestions(opportunities:ReturnType<typeof missionOpportunities>,userId:string,accountId:string){
 const definitions=[
  {id:'SUGGEST_STOCK',tier:'PROTECT_STOCK',title:'Revisar risco de estoque',days:7,cadenceMinutes:360,reason:'Risco observado de estoque'},
  {id:'SUGGEST_MARGIN',tier:'PROTECT_MARGIN',title:'Revisar margem observada',days:30,cadenceMinutes:1440,reason:'Contribuição histórica negativa'},
  {id:'SUGGEST_EVIDENCE',tier:'COLLECT_EVIDENCE',title:'Revisar evidências faltantes',days:30,cadenceMinutes:1440,reason:'Evidência insuficiente'},
 ] as const;
 return definitions.flatMap(({tier,...definition})=>{
  const sources=opportunities.filter(o=>o.tier===tier).map(o=>({listingId:o.listingId,planId:o.planId,stepId:o.stepId,snapshotId:o.snapshotId,observedAt:o.observedAt,observedProfitCents:o.observedProfitCents,observedStockDays:o.observedStockDays})).sort((a,b)=>a.stepId.localeCompare(b.stepId));
  if(!sources.length)return [];
  return [{...definition,sourceCount:sources.length,fingerprint:createHash('sha256').update(JSON.stringify([userId,accountId,definition,sources])).digest('hex'),sources,requiresApproval:true as const}];
 });
}
/** Derive inert skill proposals from current, audited operational failures.
 * A saved template does not grant permissions, change policies or retry the failure. */
function recoverySkillSuggestions(db:LocalDatabase,actor:Actor,accountId:string){
 getDirectorPolicy(db,actor,accountId);
 const definitions=[
  {id:'SUGGEST_ROUTE_REVIEW',pauseReason:'BROWSER_ROUTE_UNAVAILABLE',title:'Revisar rota e sessão autorizada',days:7,cadenceMinutes:1440,reason:'Missão suspensa: validar nova rota antes da recuperação'},
  {id:'SUGGEST_RECEIPT_REVIEW',pauseReason:'RECEIPT_REVIEW',title:'Revisar integridade de recibos',days:7,cadenceMinutes:1440,reason:'Missão suspensa: preservar recibos e investigar inconsistências'}
 ] as const;
 const rows=db.rows<Pick<Row,'id'|'last_slot'|'pause_reason'|'updated_at'>>(`SELECT m.id,m.last_slot,m.pause_reason,m.updated_at FROM autonomous_missions m
 WHERE m.user_id=? AND m.account_id=? AND m.enabled=0 AND m.pause_reason IN ('BROWSER_ROUTE_UNAVAILABLE','RECEIPT_REVIEW') AND m.last_slot IS NOT NULL
 AND EXISTS(SELECT 1 FROM audit_log a WHERE a.action='AUTONOMOUS_MISSION_PAUSED' AND a.entity_id=m.id AND a.account_id=m.account_id AND json_extract(CASE WHEN json_valid(a.after_json) THEN a.after_json ELSE '{}' END,'$.reason')=m.pause_reason AND json_extract(CASE WHEN json_valid(a.after_json) THEN a.after_json ELSE '{}' END,'$.initiatorUserId')=m.user_id)
 ORDER BY m.updated_at DESC,m.id LIMIT 50`,actor.userId,accountId);
 return definitions.flatMap(({pauseReason,...definition})=>{
  const sources=rows.filter(row=>row.pause_reason===pauseReason).map(row=>({missionId:row.id,slot:row.last_slot,reason:pauseReason,updatedAt:row.updated_at})).sort((a,b)=>a.missionId.localeCompare(b.missionId));
  if(!sources.length)return [];
  return [{...definition,sourceCount:sources.length,fingerprint:createHash('sha256').update(JSON.stringify([actor.userId,accountId,definition,sources])).digest('hex'),sources,requiresApproval:true as const,kind:'RECOVERY_REVIEW' as const}];
 });
}
function allSkillSuggestions(db:LocalDatabase,actor:Actor,accountId:string,opportunities=missionOpportunities(db,actor,accountId)){
 return [...missionSuggestions(opportunities,actor.userId,accountId),...recoverySkillSuggestions(db,actor,accountId)];
}
export function autonomousStatus(db:LocalDatabase,actor:Actor,accountId:string){
 getDirectorPolicy(db,actor,accountId);
 const context=readAutonomousContext(db,actor,accountId);
 const missions=db.rows<Row>('SELECT * FROM autonomous_missions WHERE user_id=? AND account_id=? ORDER BY enabled DESC,created_at DESC,id LIMIT 50',actor.userId,accountId).map(row=>{
  const m=missionSchema.parse(JSON.parse(row.definition_json)),plans=batches(db,row),collections=collectionRows(db,row).map(c=>({id:c.id,planId:c.plan_id,status:c.status,reason:c.reason})),receiptIssues=missionReceiptIssues(db,row.id,row.last_slot,row.user_id,row.account_id);
  return {id:row.id,title:m.title,listingIds:m.listingIds,days:m.days,cadenceMinutes:m.cadenceMinutes,enabled:row.enabled===1,nextAt:row.enabled===1?row.next_at:null,lastSlot:row.last_slot,pauseReason:row.pause_reason,browserRead:m.browserRead===true,plans,collections,receiptIssues,recalledContext:recallContext(context,m.title),status:row.pause_reason?'PAUSED':!row.enabled?'STOPPED':receiptIssues.length?'REVIEW':plans.some(p=>p.pauseReason||p.status==='CANCELLED')||collections.some(c=>c.status==='REVIEW')?'REVIEW':plans.some(p=>p.status==='PENDING')?'RUNNING':collections.some(c=>c.status==='QUEUED'||c.status==='CLAIMED')?'WAITING_BROWSER':'SCHEDULED'};
 });
 const opportunities=missionOpportunities(db,actor,accountId),lessons=missionLessons(db,actor,accountId);
 const suggestions=allSkillSuggestions(db,actor,accountId,opportunities);
 const usage=db.row<{completed:number;parallel:number}>(`SELECT COUNT(*) completed,COALESCE(SUM(CASE WHEN json_valid(s.result_json) THEN CASE WHEN json_extract(s.result_json,'$.analyses[0].parallelExecution.mode')='LOCAL_WORKERS' THEN 1 ELSE 0 END ELSE 0 END),0) parallel FROM autonomous_missions m JOIN autonomous_mission_batches b ON b.mission_id=m.id JOIN director_plans p ON p.id=b.plan_id AND p.user_id=m.user_id AND p.account_id=m.account_id JOIN director_plan_steps s ON s.plan_id=p.id WHERE m.user_id=? AND m.account_id=? AND s.status='COMPLETED'`,actor.userId,accountId)??{completed:0,parallel:0};
 const models=missionModelUsage(db,actor.userId,accountId);
 return {profile:profile(db,actor,accountId),missions,context,opportunities,lessons,alertHistory:missionAlertHistory(db,actor,accountId),engineeringBriefs:missionEngineeringBriefs(db,actor,accountId),skills:autonomousSkills,customSkills:listCustomSkills(db,actor,accountId),suggestions,usage:{...usage,advisorAttempts:models.attempts,advisorToday:models.today,advisorInconclusive:models.inconclusive,advisorElapsedMs:models.elapsedMs,advisorDailyLimit:AUTONOMOUS_LOCAL_DAILY_LIMIT,externalAiAllowed:false,localWorkerLimit:2},mode:'RECOMMENDATION_ONLY' as const};
}
type RecoveryRoute={url:string;receiptAt:string};
/** Trusted service supplies a freshly verified route, never the IPC caller.
 * Recover only a missing browser route, never replay local analysis or claimed work. */
export function autonomousUpdate(db:LocalDatabase,actor:Actor,raw:unknown,recoveryRoute?:RecoveryRoute){
 const i=autonomousUpdateSchema.parse(raw);
 return db.transaction(()=>{
  const cfg=getDirectorPolicy(db,actor,i.accountId),at=stamp();
  if(i.action==='REMEMBER'||i.action==='FORGET'){
   updateAutonomousContext(db,actor,i);
  }else if(i.action==='APPROVE_SUGGESTION'){
   const suggestion=allSkillSuggestions(db,actor,i.accountId).find(k=>k.id===i.suggestionId&&k.fingerprint===i.fingerprint);
   if(!suggestion)throw Error('sugestão alterada ou evidência indisponível; recarregue');
   const previous=db.row<{user_id:string;account_id:string}>('SELECT user_id,account_id FROM autonomous_custom_skills WHERE id=?',i.skillId);
   if(previous){
    if(previous.user_id!==actor.userId||previous.account_id!==i.accountId||!db.row("SELECT 1 FROM audit_log WHERE action='AUTONOMOUS_SUGGESTION_APPROVED' AND entity_id=? AND account_id=? AND actor_user_id=? AND json_extract(after_json,'$.details.fingerprint')=?",i.skillId,i.accountId,actor.userId,i.fingerprint))throw Error('identificador de habilidade indisponível');
    return autonomousStatus(db,actor,i.accountId);
   }
   // A different client request ID must not create a duplicate active template.
   if(db.row(`SELECT 1 FROM audit_log a JOIN autonomous_custom_skills k ON k.id=a.entity_id AND k.account_id=a.account_id AND k.user_id=a.actor_user_id WHERE a.action='AUTONOMOUS_SUGGESTION_APPROVED' AND a.account_id=? AND a.actor_user_id=? AND json_extract(CASE WHEN json_valid(a.after_json) THEN a.after_json ELSE '{}' END,'$.details.fingerprint')=?`,i.accountId,actor.userId,i.fingerprint))throw Error('modelo desta sugestão já salvo');
   updateCustomSkill(db,actor,{action:'SAVE_SKILL',accountId:i.accountId,skillId:i.skillId,expectedRevision:null,title:suggestion.title,days:suggestion.days,cadenceMinutes:suggestion.cadenceMinutes,confirmed:true});
   audit(db,actor,i.accountId,i.skillId,'AUTONOMOUS_SUGGESTION_APPROVED',{suggestionId:suggestion.id,fingerprint:suggestion.fingerprint,sources:suggestion.sources,explicit:true,activated:false});
  }else if(i.action==='SAVE_SKILL'||i.action==='DELETE_SKILL'){
   updateCustomSkill(db,actor,i);
  }else if(i.action==='PROFILE'||i.action==='RESET_PROFILE'){
   if(profile(db,actor,i.accountId).revision!==i.expectedRevision)throw Error('preferências revisadas; recarregue');
   if(i.action==='RESET_PROFILE')db.db.prepare('DELETE FROM autonomous_profiles WHERE user_id=? AND account_id=?').run(actor.userId,i.accountId);
   else db.db.prepare('INSERT INTO autonomous_profiles(user_id,account_id,revision,preferences_json,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,account_id) DO UPDATE SET revision=excluded.revision,preferences_json=excluded.preferences_json,updated_at=excluded.updated_at').run(actor.userId,i.accountId,randomUUID(),JSON.stringify(i.preferences),at);
   audit(db,actor,i.accountId,actor.userId,'AUTONOMOUS_PROFILE_'+i.action,{explicit:true});
  }else if(i.action==='CREATE'){
   if(!cfg.policy.enabled||!cfg.policy.automatic||cfg.revision!==i.mission.expectedRevision||cfg.policy.collectEvidence!==(i.mission.browserRead===true)||cfg.policy.officialApiEvidence)throw Error('política automática, modo de coleta e revisão atual necessários; API oficial não disponível para missões');
   const m=missionSchema.parse({...i.mission,ownerId:actor.userId,accountId:i.accountId,enabled:true});
   const definition=JSON.stringify(m),existing=db.row<Row>('SELECT * FROM autonomous_missions WHERE id=?',m.missionId);
   if(existing){if(existing.user_id!==actor.userId||existing.account_id!==i.accountId||existing.definition_json!==definition)throw Error('identificador de missão indisponível');return autonomousStatus(db,actor,i.accountId);}
   if((db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_missions WHERE user_id=? AND account_id=? AND enabled=1',actor.userId,i.accountId)?.n??0)>=10)throw Error('limite de missões ativas');
   for(const listing of m.listingIds)if(!db.row("SELECT id FROM listings WHERE id=? AND account_id=? AND status<>'CLOSED'",listing,i.accountId))throw Error('anúncio indisponível ou fora da loja');
   db.db.prepare('INSERT INTO autonomous_missions(id,user_id,account_id,definition_json,enabled,next_at,created_at,updated_at) VALUES(?,?,?,?,1,?,?,?)').run(m.missionId,actor.userId,i.accountId,definition,new Date(m.startsAt).toISOString(),at,at);
   audit(db,actor,i.accountId,m.missionId,'AUTONOMOUS_MISSION_CREATED',{explicit:true,revision:cfg.revision});
  }else if(i.action==='RECOVER_BROWSER'){
   const row=db.row<Row>('SELECT * FROM autonomous_missions WHERE id=? AND user_id=? AND account_id=?',i.missionId,actor.userId,i.accountId);
   if(!row||row.enabled!==0||row.pause_reason!=='BROWSER_ROUTE_UNAVAILABLE'||!row.last_slot)throw Error('missão sem recuperação de rota elegível');
   const m=missionSchema.parse(JSON.parse(row.definition_json));
   if(m.ownerId!==actor.userId||m.accountId!==i.accountId||m.browserRead!==true||m.expectedRevision!==cfg.revision||!cfg.policy.enabled||!cfg.policy.automatic||!cfg.policy.collectEvidence||cfg.policy.officialApiEvidence)throw Error('política ou escopo mudou; crie outra missão');
   const observed=Date.parse(recoveryRoute?.receiptAt??'');
   if(!recoveryRoute||!Number.isFinite(observed)||observed<=Date.parse(row.updated_at)||observed>Date.now())throw Error('nova rota comprovada após a suspensão necessária');
   if(missionReceiptIssues(db,row.id,row.last_slot,row.user_id,row.account_id).length)throw Error('recibo indisponível; revisão necessária');
   const previous=batches(db,row),collections=collectionRows(db,row);
   if(!previous.length||previous.some(p=>p.pauseReason||p.status==='CANCELLED')||collections.some(c=>c.status!=='RECONCILED'))throw Error('lote exige revisão; não repetir coleta anterior');
   if((db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_missions WHERE user_id=? AND account_id=? AND enabled=1',actor.userId,i.accountId)?.n??0)>=10)throw Error('limite de missões ativas');
   const pending=previous.flatMap(p=>getDirectorPlan(db,actor,{accountId:i.accountId,planId:p.planId}).steps.filter(step=>step.status==='COMPLETED'&&step.result?.analyses[0]?.directorPriority?.tier==='COLLECT_EVIDENCE'&&!collections.some(c=>c.step_id===step.id)).map(step=>({planId:p.planId,stepId:step.id,listingId:step.listingId})));
   if(!pending.length)throw Error('nenhuma coleta pendente recuperável');
   for(const listing of m.listingIds)if(!db.row("SELECT id FROM listings WHERE id=? AND account_id=? AND status<>'CLOSED'",listing,i.accountId))throw Error('anúncio indisponível');
   db.db.prepare('UPDATE autonomous_missions SET enabled=1,pause_reason=NULL,updated_at=? WHERE id=?').run(at,row.id);
   for(const step of pending){
    queueCollection(db,actor.userId,i.accountId,step.planId,step.stepId,recoveryRoute.url,m.expectedRevision);
    if(!db.row("SELECT 1 FROM director_collections WHERE plan_id=? AND step_id=? AND account_id=? AND user_id=? AND status='QUEUED'",step.planId,step.stepId,i.accountId,actor.userId))throw Error('coleta recuperada sem confirmação');
   }
   audit(db,actor,i.accountId,row.id,'AUTONOMOUS_MISSION_BROWSER_RECOVERED',{slot:row.last_slot,steps:pending.map(x=>x.stepId),routeReceiptAt:recoveryRoute.receiptAt,analysisReplayed:false,explicit:true});
  }else{
   const row=db.row<Row>('SELECT * FROM autonomous_missions WHERE id=? AND user_id=? AND account_id=?',i.missionId,actor.userId,i.accountId);
   if(!row)throw Error('missão pessoal não encontrada');
   stopCollections(db,row);
   for(const plan of batches(db,row))if(plan.status==='PENDING')cancelDirectorPlan(db,actor,{accountId:i.accountId,planId:plan.planId});
   db.db.prepare('UPDATE autonomous_missions SET enabled=0,pause_reason=NULL,updated_at=? WHERE id=?').run(at,row.id);
   audit(db,actor,i.accountId,row.id,'AUTONOMOUS_MISSION_STOPPED',{preservedReceipts:true});
  }
  return autonomousStatus(db,actor,i.accountId);
 });
}
export function dueAutonomousMissions(db:LocalDatabase,now=stamp()){
 return db.rows<Pick<Row,'id'|'user_id'|'account_id'>>(`SELECT m.id,m.user_id,m.account_id FROM autonomous_missions m WHERE m.enabled=1 AND m.pause_reason IS NULL AND (
 m.next_at<=? OR EXISTS(SELECT 1 FROM autonomous_mission_batches b JOIN director_plans p ON p.id=b.plan_id WHERE b.mission_id=m.id AND b.slot=m.last_slot AND (p.pause_reason IS NOT NULL OR p.status='CANCELLED'))
 OR EXISTS(SELECT 1 FROM autonomous_mission_batches b JOIN director_collections c ON c.plan_id=b.plan_id WHERE b.mission_id=m.id AND b.slot=m.last_slot AND (c.status='REVIEW' OR c.status='QUEUED' AND c.created_at<=? OR c.status='CLAIMED' AND (c.claimed_at IS NULL OR c.claimed_at<=?)))
 ) ORDER BY CASE WHEN m.next_at>? THEN 0 ELSE 1 END,m.next_at,m.id LIMIT 2`,now,new Date(Date.parse(now)-86400000).toISOString(),new Date(Date.parse(now)-1800000).toISOString(),now);
}
export function pauseAutonomousMission(db:LocalDatabase,id:string,reason:'OWNER_REVOKED'|'POLICY_OR_DISPATCH_FAILED'|'PLAN_REVIEW'|'BROWSER_ROUTE_UNAVAILABLE'|'RECEIPT_REVIEW'){
 db.transaction(()=>{
  const row=db.row<Row>('SELECT * FROM autonomous_missions WHERE id=? AND enabled=1',id);
  if(!row||row.pause_reason)return;
  stopCollections(db,row);
  db.db.prepare('UPDATE autonomous_missions SET enabled=0,pause_reason=?,updated_at=? WHERE id=?').run(reason,stamp(),id);
  db.db.prepare('INSERT INTO audit_log(at,action,entity,entity_id,account_id,result,after_json,correlation_id) VALUES(?,?,?,?,?,?,?,?)').run(stamp(),'AUTONOMOUS_MISSION_PAUSED','autonomous',id,row.account_id,'BLOCKED',JSON.stringify({reason,initiatorUserId:row.user_id,executor:'local_scheduler'}),randomUUID());
 });
}
/** Trusted service only: permission and emergency stop must be checked by caller.
 * Atomic plan/slot mapping; existing Director remains sole executor. */
export function dispatchAutonomousMission(db:LocalDatabase,actor:Actor,accountId:string,id:string,now=Date.now()){
 return db.transaction(()=>{
  const row=db.row<Row>('SELECT * FROM autonomous_missions WHERE id=? AND user_id=? AND account_id=? AND enabled=1 AND pause_reason IS NULL',id,actor.userId,accountId);
  if(!row)return 0;
  const m=missionSchema.parse(JSON.parse(row.definition_json)),cfg=getDirectorPolicy(db,actor,accountId);
  if(m.ownerId!==actor.userId||m.accountId!==accountId||cfg.revision!==m.expectedRevision||!cfg.policy.enabled||!cfg.policy.automatic||cfg.policy.collectEvidence!==(m.browserRead===true)||cfg.policy.officialApiEvidence)throw Error('política ou escopo mudou');
  const prior=batches(db,row);
  const collections=collectionRows(db,row);
  if(missionReceiptIssues(db,row.id,row.last_slot,row.user_id,row.account_id).length){pauseAutonomousMission(db,id,'RECEIPT_REVIEW');return 0;}
  for(const c of collections){if((c.status==='QUEUED'&&now-Date.parse(c.created_at)>86400000)||(c.status==='CLAIMED'&&(!c.claimed_at||now-Date.parse(c.claimed_at)>1800000))){reviewCollection(db,null,c,'MISSION_COLLECTION_TIMEOUT');pauseAutonomousMission(db,id,'PLAN_REVIEW');return 0;}}
  if(collections.some(c=>c.status==='REVIEW')){pauseAutonomousMission(db,id,'PLAN_REVIEW');return 0;}
  if(prior.some(p=>p.pauseReason||p.status==='CANCELLED')){pauseAutonomousMission(db,id,'PLAN_REVIEW');return 0;}
  if(Date.parse(row.next_at)>now)return 0;
  if(collections.some(c=>c.status==='QUEUED'||c.status==='CLAIMED')){db.db.prepare('UPDATE autonomous_missions SET next_at=? WHERE id=?').run(new Date(now+60000).toISOString(),id);return 0;}
  if(prior.some(p=>p.status==='PENDING')){db.db.prepare('UPDATE autonomous_missions SET next_at=? WHERE id=?').run(new Date(now+60000).toISOString(),id);return 0;}
  // Adapt only at a new slot, from the same mission's last completed cycle.
  // The transaction commits the resulting batch IDs and slot together.
  const previousObservations=row.last_slot?missionOpportunities(db,actor,accountId,now,{missionId:row.id,slot:row.last_slot}):[];
  const adaptive=adaptiveListingOrder(m.listingIds,previousObservations,now);
  const p=previewMission({...m,listingIds:adaptive.listingIds},cfg.policy,now,row.last_slot??undefined);
  if(p.status!=='READY'||!p.slot){db.db.prepare('UPDATE autonomous_missions SET next_at=? WHERE id=?').run(p.nextAt,id);return 0;}
  const requests=approvedMissionRequests(p,{fingerprint:p.fingerprint,slot:p.slot,confirmed:true});
  for(const request of requests){
   const plan=createDirectorPlan(db,actor,request);
   db.db.prepare('INSERT INTO autonomous_mission_batches(mission_id,slot,request_id,plan_id) VALUES(?,?,?,?)').run(id,p.slot,request.requestId,plan.id);
  }
  db.db.prepare('UPDATE autonomous_missions SET last_slot=?,next_at=?,updated_at=? WHERE id=?').run(p.slot,p.nextAt,stamp(),id);
  audit(db,actor,accountId,id,'AUTONOMOUS_MISSION_DISPATCHED',{slot:p.slot,batches:requests.length,adaptivePriorities:adaptive.priorities,authorizedListingCount:m.listingIds.length});
  return requests.length;
 });
}
