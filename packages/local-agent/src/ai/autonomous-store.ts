import {missionModelUsage,AUTONOMOUS_LOCAL_DAILY_LIMIT} from './autonomous-model-budget';
import {saveSkillSchema,deleteSkillSchema,listCustomSkills,updateCustomSkill} from './autonomous-skills';
import {recallContext} from './autonomous-recall';
import {reviewCollection,type CollectionRow} from './director-collections';
import {rememberSchema,forgetSchema,readAutonomousContext,updateAutonomousContext,missionOpportunities,missionLessons,autonomousSkills} from './autonomous-insights';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {getDirectorPolicy,createDirectorPlan,cancelDirectorPlan} from './director-plans';
import {missionSchema,previewMission,approvedMissionRequests} from './autonomous-missions';

type Actor=Parameters<typeof getDirectorPolicy>[1];
const account=z.string().min(1).max(200);
const uuid=z.string().uuid();
const preferencesSchema=z.object({name:z.string().trim().min(1).max(40).regex(/^[\p{L}\p{N} -]+$/u),tone:z.enum(['DIRECT','DETAILED','EXECUTIVE']),focus:z.enum(['PROFIT','STOCK','CONVERSION','GROWTH'])}).strict();
const defaultPreferences={name:'Jarvis',tone:'EXECUTIVE',focus:'PROFIT'} as const;
const createSchema=missionSchema.omit({ownerId:true,accountId:true,enabled:true}).extend({listingIds:z.array(account).min(1).max(20).refine(v=>new Set(v).size===v.length)}).strict();
export const autonomousUpdateSchema=z.discriminatedUnion('action',[
 rememberSchema,forgetSchema,saveSkillSchema,deleteSkillSchema,
 z.object({action:z.literal('PROFILE'),accountId:account,expectedRevision:uuid.nullable(),preferences:preferencesSchema,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal('RESET_PROFILE'),accountId:account,expectedRevision:uuid,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal('CREATE'),accountId:account,mission:createSchema,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal('STOP'),accountId:account,missionId:uuid,confirmed:z.literal(true)}).strict(),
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
export function autonomousStatus(db:LocalDatabase,actor:Actor,accountId:string){
 getDirectorPolicy(db,actor,accountId);
 const context=readAutonomousContext(db,actor,accountId);
 const missions=db.rows<Row>('SELECT * FROM autonomous_missions WHERE user_id=? AND account_id=? ORDER BY enabled DESC,created_at DESC,id LIMIT 50',actor.userId,accountId).map(row=>{
  const m=missionSchema.parse(JSON.parse(row.definition_json)),plans=batches(db,row),collections=collectionRows(db,row).map(c=>({id:c.id,planId:c.plan_id,status:c.status,reason:c.reason}));
  return {id:row.id,title:m.title,listingIds:m.listingIds,days:m.days,cadenceMinutes:m.cadenceMinutes,enabled:row.enabled===1,nextAt:row.enabled===1?row.next_at:null,lastSlot:row.last_slot,pauseReason:row.pause_reason,browserRead:m.browserRead===true,plans,collections,recalledContext:recallContext(context,m.title),status:row.pause_reason?'PAUSED':!row.enabled?'STOPPED':plans.some(p=>p.pauseReason||p.status==='CANCELLED')||collections.some(c=>c.status==='REVIEW')?'REVIEW':plans.some(p=>p.status==='PENDING')?'RUNNING':collections.some(c=>c.status==='QUEUED'||c.status==='CLAIMED')?'WAITING_BROWSER':'SCHEDULED'};
 });
 const opportunities=missionOpportunities(db,actor,accountId),lessons=missionLessons(db,actor,accountId);
 const suggestions=[
  ...(opportunities.some(o=>o.tier==='PROTECT_STOCK')?[{id:'SUGGEST_STOCK',title:'Revisar risco de estoque',days:7,cadenceMinutes:360,reason:'Risco observado de estoque'}]:[]),
  ...(opportunities.some(o=>o.tier==='PROTECT_MARGIN')?[{id:'SUGGEST_MARGIN',title:'Revisar margem observada',days:30,cadenceMinutes:1440,reason:'Contribuição histórica negativa'}]:[]),
  ...(opportunities.some(o=>o.tier==='COLLECT_EVIDENCE')?[{id:'SUGGEST_EVIDENCE',title:'Revisar evidências faltantes',days:30,cadenceMinutes:1440,reason:'Evidência insuficiente'}]:[]),
 ];
 const usage=db.row<{completed:number;parallel:number}>(`SELECT COUNT(*) completed,COALESCE(SUM(CASE WHEN json_valid(s.result_json) THEN CASE WHEN json_extract(s.result_json,'$.analyses[0].parallelExecution.mode')='LOCAL_WORKERS' THEN 1 ELSE 0 END ELSE 0 END),0) parallel FROM autonomous_missions m JOIN autonomous_mission_batches b ON b.mission_id=m.id JOIN director_plans p ON p.id=b.plan_id AND p.user_id=m.user_id AND p.account_id=m.account_id JOIN director_plan_steps s ON s.plan_id=p.id WHERE m.user_id=? AND m.account_id=? AND s.status='COMPLETED'`,actor.userId,accountId)??{completed:0,parallel:0};
 const models=missionModelUsage(db,actor.userId,accountId);
 return {profile:profile(db,actor,accountId),missions,context,opportunities,lessons,skills:autonomousSkills,customSkills:listCustomSkills(db,actor,accountId),suggestions,usage:{...usage,advisorAttempts:models.attempts,advisorToday:models.today,advisorInconclusive:models.inconclusive,advisorElapsedMs:models.elapsedMs,advisorDailyLimit:AUTONOMOUS_LOCAL_DAILY_LIMIT,externalAiAllowed:false,localWorkerLimit:2},mode:'RECOMMENDATION_ONLY' as const};
}
export function autonomousUpdate(db:LocalDatabase,actor:Actor,raw:unknown){
 const i=autonomousUpdateSchema.parse(raw);
 return db.transaction(()=>{
  const cfg=getDirectorPolicy(db,actor,i.accountId),at=stamp();
  if(i.action==='REMEMBER'||i.action==='FORGET'){
   updateAutonomousContext(db,actor,i);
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
export function pauseAutonomousMission(db:LocalDatabase,id:string,reason:'OWNER_REVOKED'|'POLICY_OR_DISPATCH_FAILED'|'PLAN_REVIEW'){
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
  for(const c of collections){if((c.status==='QUEUED'&&now-Date.parse(c.created_at)>86400000)||(c.status==='CLAIMED'&&(!c.claimed_at||now-Date.parse(c.claimed_at)>1800000))){reviewCollection(db,null,c,'MISSION_COLLECTION_TIMEOUT');pauseAutonomousMission(db,id,'PLAN_REVIEW');return 0;}}
  if(collections.some(c=>c.status==='REVIEW')){pauseAutonomousMission(db,id,'PLAN_REVIEW');return 0;}
  if(prior.some(p=>p.pauseReason||p.status==='CANCELLED')){pauseAutonomousMission(db,id,'PLAN_REVIEW');return 0;}
  if(Date.parse(row.next_at)>now)return 0;
  if(collections.some(c=>c.status==='QUEUED'||c.status==='CLAIMED')){db.db.prepare('UPDATE autonomous_missions SET next_at=? WHERE id=?').run(new Date(now+60000).toISOString(),id);return 0;}
  if(prior.some(p=>p.status==='PENDING')){db.db.prepare('UPDATE autonomous_missions SET next_at=? WHERE id=?').run(new Date(now+60000).toISOString(),id);return 0;}
  const p=previewMission(m,cfg.policy,now,row.last_slot??undefined);
  if(p.status!=='READY'||!p.slot){db.db.prepare('UPDATE autonomous_missions SET next_at=? WHERE id=?').run(p.nextAt,id);return 0;}
  const requests=approvedMissionRequests(p,{fingerprint:p.fingerprint,slot:p.slot,confirmed:true});
  for(const request of requests){
   const plan=createDirectorPlan(db,actor,request);
   db.db.prepare('INSERT INTO autonomous_mission_batches(mission_id,slot,request_id,plan_id) VALUES(?,?,?,?)').run(id,p.slot,request.requestId,plan.id);
  }
  db.db.prepare('UPDATE autonomous_missions SET last_slot=?,next_at=?,updated_at=? WHERE id=?').run(p.slot,p.nextAt,stamp(),id);
  audit(db,actor,accountId,id,'AUTONOMOUS_MISSION_DISPATCHED',{slot:p.slot,batches:requests.length});
  return requests.length;
 });
}
