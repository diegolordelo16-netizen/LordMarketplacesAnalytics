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
 rememberSchema,forgetSchema,
 z.object({action:z.literal('PROFILE'),accountId:account,expectedRevision:uuid.nullable(),preferences:preferencesSchema,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal('RESET_PROFILE'),accountId:account,expectedRevision:uuid,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal('CREATE'),accountId:account,mission:createSchema,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal('STOP'),accountId:account,missionId:uuid,confirmed:z.literal(true)}).strict(),
]);
type Row={id:string;user_id:string;account_id:string;definition_json:string;enabled:number;next_at:string;last_slot:string|null;pause_reason:string|null;created_at:string;updated_at:string};
const stamp=()=>new Date().toISOString();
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
export function autonomousStatus(db:LocalDatabase,actor:Actor,accountId:string){
 getDirectorPolicy(db,actor,accountId);
 const missions=db.rows<Row>('SELECT * FROM autonomous_missions WHERE user_id=? AND account_id=? ORDER BY enabled DESC,created_at DESC,id LIMIT 50',actor.userId,accountId).map(row=>{
  const m=missionSchema.parse(JSON.parse(row.definition_json)),plans=batches(db,row);
  return {id:row.id,title:m.title,listingIds:m.listingIds,days:m.days,cadenceMinutes:m.cadenceMinutes,enabled:row.enabled===1,nextAt:row.enabled===1?row.next_at:null,lastSlot:row.last_slot,pauseReason:row.pause_reason,plans,status:row.pause_reason?'PAUSED':!row.enabled?'STOPPED':plans.some(p=>p.pauseReason||p.status==='CANCELLED')?'REVIEW':plans.some(p=>p.status==='PENDING')?'RUNNING':'SCHEDULED'};
 });
 return {profile:profile(db,actor,accountId),missions,context:readAutonomousContext(db,actor,accountId),opportunities:missionOpportunities(db,actor,accountId),lessons:missionLessons(db,actor,accountId),skills:autonomousSkills,mode:'RECOMMENDATION_ONLY' as const};
}
export function autonomousUpdate(db:LocalDatabase,actor:Actor,raw:unknown){
 const i=autonomousUpdateSchema.parse(raw);
 return db.transaction(()=>{
  const cfg=getDirectorPolicy(db,actor,i.accountId),at=stamp();
  if(i.action==='REMEMBER'||i.action==='FORGET'){
   updateAutonomousContext(db,actor,i);
  }else if(i.action==='PROFILE'||i.action==='RESET_PROFILE'){
   if(profile(db,actor,i.accountId).revision!==i.expectedRevision)throw Error('preferências revisadas; recarregue');
   if(i.action==='RESET_PROFILE')db.db.prepare('DELETE FROM autonomous_profiles WHERE user_id=? AND account_id=?').run(actor.userId,i.accountId);
   else db.db.prepare('INSERT INTO autonomous_profiles(user_id,account_id,revision,preferences_json,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,account_id) DO UPDATE SET revision=excluded.revision,preferences_json=excluded.preferences_json,updated_at=excluded.updated_at').run(actor.userId,i.accountId,randomUUID(),JSON.stringify(i.preferences),at);
   audit(db,actor,i.accountId,actor.userId,'AUTONOMOUS_PROFILE_'+i.action,{explicit:true});
  }else if(i.action==='CREATE'){
   if(!cfg.policy.enabled||!cfg.policy.automatic||cfg.revision!==i.mission.expectedRevision||cfg.policy.collectEvidence||cfg.policy.officialApiEvidence)throw Error('política automática local e revisão atual necessárias');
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
   for(const plan of batches(db,row))if(plan.status==='PENDING')cancelDirectorPlan(db,actor,{accountId:i.accountId,planId:plan.planId});
   db.db.prepare('UPDATE autonomous_missions SET enabled=0,pause_reason=NULL,updated_at=? WHERE id=?').run(at,row.id);
   audit(db,actor,i.accountId,row.id,'AUTONOMOUS_MISSION_STOPPED',{preservedReceipts:true});
  }
  return autonomousStatus(db,actor,i.accountId);
 });
}
export function dueAutonomousMissions(db:LocalDatabase,now=stamp()){
 return db.rows<Pick<Row,'id'|'user_id'|'account_id'>>('SELECT id,user_id,account_id FROM autonomous_missions WHERE enabled=1 AND pause_reason IS NULL AND next_at<=? ORDER BY next_at,id LIMIT 2',now);
}
export function pauseAutonomousMission(db:LocalDatabase,id:string,reason:'OWNER_REVOKED'|'POLICY_OR_DISPATCH_FAILED'|'PLAN_REVIEW'){
 db.transaction(()=>{
  const row=db.row<Row>('SELECT * FROM autonomous_missions WHERE id=? AND enabled=1',id);
  if(!row||row.pause_reason)return;
  db.db.prepare('UPDATE autonomous_missions SET enabled=0,pause_reason=?,updated_at=? WHERE id=?').run(reason,stamp(),id);
  db.db.prepare('INSERT INTO audit_log(at,action,entity,entity_id,account_id,result,after_json,correlation_id) VALUES(?,?,?,?,?,?,?,?)').run(stamp(),'AUTONOMOUS_MISSION_PAUSED','autonomous',id,row.account_id,'BLOCKED',JSON.stringify({reason,initiatorUserId:row.user_id,executor:'local_scheduler'}),randomUUID());
 });
}
/** Trusted service only: permission and emergency stop must be checked by caller.
 * Atomic plan/slot mapping; existing Director remains sole executor. */
export function dispatchAutonomousMission(db:LocalDatabase,actor:Actor,accountId:string,id:string,now=Date.now()){
 return db.transaction(()=>{
  const row=db.row<Row>('SELECT * FROM autonomous_missions WHERE id=? AND user_id=? AND account_id=? AND enabled=1 AND pause_reason IS NULL',id,actor.userId,accountId);
  if(!row||Date.parse(row.next_at)>now)return 0;
  const m=missionSchema.parse(JSON.parse(row.definition_json)),cfg=getDirectorPolicy(db,actor,accountId);
  if(m.ownerId!==actor.userId||m.accountId!==accountId||cfg.revision!==m.expectedRevision||!cfg.policy.enabled||!cfg.policy.automatic||cfg.policy.collectEvidence||cfg.policy.officialApiEvidence)throw Error('política ou escopo mudou');
  const prior=batches(db,row);
  if(prior.some(p=>p.pauseReason||p.status==='CANCELLED')){pauseAutonomousMission(db,id,'PLAN_REVIEW');return 0;}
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
