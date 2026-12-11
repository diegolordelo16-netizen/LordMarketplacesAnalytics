import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {getDirectorPolicy} from './director-plans';

type Actor=Parameters<typeof getDirectorPolicy>[1];
const account=z.string().min(1).max(200),uuid=z.string().uuid();
export const saveSkillSchema=z.object({action:z.literal('SAVE_SKILL'),accountId:account,skillId:uuid,expectedRevision:uuid.nullable(),title:z.string().trim().min(1).max(100),days:z.number().int().min(1).max(365),cadenceMinutes:z.number().int().min(60).max(43200),confirmed:z.literal(true)}).strict();
export const deleteSkillSchema=z.object({action:z.literal('DELETE_SKILL'),accountId:account,skillId:uuid,expectedRevision:uuid,confirmed:z.literal(true)}).strict();
export function listCustomSkills(db:LocalDatabase,actor:Actor,accountId:string){
 getDirectorPolicy(db,actor,accountId);
 return db.rows<{id:string;title:string;days:number;cadenceMinutes:number;revision:string}>('SELECT id,title,days,cadence_minutes cadenceMinutes,revision FROM autonomous_custom_skills WHERE user_id=? AND account_id=? ORDER BY updated_at DESC,id LIMIT 20',actor.userId,accountId);
}
/** A skill is a reusable declarative template, never executable source, URL or tool permission. */
export function updateCustomSkill(db:LocalDatabase,actor:Actor,raw:unknown){
 const i=z.discriminatedUnion('action',[saveSkillSchema,deleteSkillSchema]).parse(raw);
 return db.transaction(()=>{
  getDirectorPolicy(db,actor,i.accountId);
  const prior=db.row<{user_id:string;account_id:string;revision:string}>('SELECT user_id,account_id,revision FROM autonomous_custom_skills WHERE id=?',i.skillId);
  if(prior&&(prior.user_id!==actor.userId||prior.account_id!==i.accountId))throw Error('habilidade indisponível');
  if((prior?.revision??null)!==i.expectedRevision)throw Error('revisão da habilidade alterada');
  const at=new Date().toISOString();
  if(i.action==='DELETE_SKILL'){
   db.db.prepare('DELETE FROM autonomous_custom_skills WHERE id=? AND user_id=? AND account_id=?').run(i.skillId,actor.userId,i.accountId);
  }else{
   if(!prior&&(db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_custom_skills WHERE user_id=? AND account_id=?',actor.userId,i.accountId)?.n??0)>=20)throw Error('limite de habilidades atingido');
   db.db.prepare('INSERT INTO autonomous_custom_skills(id,user_id,account_id,title,days,cadence_minutes,revision,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,days=excluded.days,cadence_minutes=excluded.cadence_minutes,revision=excluded.revision,updated_at=excluded.updated_at').run(i.skillId,actor.userId,i.accountId,i.title,i.days,i.cadenceMinutes,randomUUID(),at);
  }
  db.db.prepare('INSERT INTO audit_log(at,actor_user_id,actor_role,action,entity,entity_id,account_id,result,after_json,correlation_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(at,actor.userId,actor.role,'AUTONOMOUS_'+i.action,'autonomous_skill',i.skillId,i.accountId,'OK',JSON.stringify({explicit:true,mode:'TEMPLATE_ONLY'}),actor.correlationId??randomUUID());
  return listCustomSkills(db,actor,i.accountId);
 });
}
