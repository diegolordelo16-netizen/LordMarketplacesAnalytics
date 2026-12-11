import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {readDirectorPolicy,planMissionReceiptIssues,scopedReceipt} from './director-plans';
import {AGENT_KEYS} from './agents';
export type CollectionRow={id:string;plan_id:string;step_id:string;user_id:string;account_id:string;url:string;policy_revision:string;status:'QUEUED'|'CLAIMED'|'RECONCILED'|'REVIEW';created_at:string;claimed_at:string|null;finished_at:string|null;capture_key:string|null;snapshot_id:string|null;result_json:string|null;reason:string|null};
type Actor={userId:string;role:string;correlationId?:string};
const now=()=>new Date().toISOString();
export const collectionIdSchema=z.object({jobId:z.string().uuid()}).strict();
export const collectionFinishSchema=collectionIdSchema.extend({status:z.enum(['NO_DATA','STOPPED','PAUSED','PERMISSION_REVOKED'])}).strict();
export function collectionById(db:LocalDatabase,id:string){return db.row<CollectionRow>('SELECT * FROM director_collections WHERE id=?',id);}
function event(db:LocalDatabase,actor:Actor|null,row:CollectionRow,action:string,details:unknown){
 db.db.prepare('INSERT INTO audit_log(at,actor_user_id,actor_role,action,entity,entity_id,account_id,result,after_json,correlation_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(now(),actor?.userId??null,actor?.role??null,action,'director_collection',row.id,row.account_id,'OK',JSON.stringify({initiatorUserId:row.user_id,details}),actor?.correlationId??randomUUID());
}
/** Non-mission Director plans retain their existing policy. Mission collections require a live explicit opt-in. */
function missionCollectionAllowed(db:LocalDatabase,planId:string,userId:string,accountId:string){
 const row=db.row<{enabled:number;pause_reason:string|null;definition_json:string;user_id:string;account_id:string}>(`SELECT m.enabled,m.pause_reason,m.definition_json,m.user_id,m.account_id FROM autonomous_mission_batches b JOIN autonomous_missions m ON m.id=b.mission_id WHERE b.plan_id=?`,planId);
 if(!row)return true;
 try{
  if(row.enabled!==1||row.pause_reason!==null||row.user_id!==userId||row.account_id!==accountId||JSON.parse(row.definition_json).browserRead!==true)return false;
  // The browser must observe the same batch-wide review gate as local steps.
  return !planMissionReceiptIssues(db,planId,userId,accountId).length&&!db.row(`SELECT 1 FROM autonomous_mission_batches b JOIN autonomous_mission_batches sibling ON sibling.mission_id=b.mission_id AND sibling.slot=b.slot JOIN director_plans q ON q.id=sibling.plan_id WHERE b.plan_id=? AND (q.pause_reason IS NOT NULL OR q.status='CANCELLED' OR EXISTS(SELECT 1 FROM director_collections c WHERE c.plan_id=q.id AND c.status='REVIEW'))`,planId);
 }catch{return false;}
}
export function collectionAllowed(db:LocalDatabase,row:CollectionRow){
 if(!missionCollectionAllowed(db,row.plan_id,row.user_id,row.account_id))return false;
 const cfg=readDirectorPolicy(db,row.user_id,row.account_id);
 return (!row.claimed_at||Date.now()-Date.parse(row.claimed_at)<=30*60000)&&cfg.revision===row.policy_revision&&cfg.policy.enabled&&cfg.policy.automatic&&cfg.policy.collectEvidence&&!!db.row("SELECT a.id FROM accounts a JOIN marketplaces m ON m.id=a.marketplace AND m.enabled=1 WHERE a.id=? AND a.is_active=1 AND a.verified_by_user=1",row.account_id)&&!!db.row("SELECT id FROM director_plans WHERE id=? AND user_id=? AND account_id=? AND status<>'CANCELLED'",row.plan_id,row.user_id,row.account_id);
}
export function queueCollection(db:LocalDatabase,userId:string,accountId:string,planId:string,stepId:string,url:string,revision:string){
 if(!missionCollectionAllowed(db,planId,userId,accountId))return;
 if(!db.row("SELECT id FROM director_plans WHERE id=? AND user_id=? AND account_id=? AND automatic=1 AND status<>'CANCELLED'",planId,userId,accountId))return;
 const cfg=readDirectorPolicy(db,userId,accountId);
 if(!cfg.policy.collectEvidence||!cfg.policy.automatic||!cfg.policy.enabled||cfg.revision!==revision)return;
 const id=randomUUID();
 const changed=db.db.prepare("INSERT OR IGNORE INTO director_collections(id,plan_id,step_id,user_id,account_id,url,policy_revision,status,created_at) VALUES(?,?,?,?,?,?,?,'QUEUED',?)").run(id,planId,stepId,userId,accountId,url,revision,now());
 if(Number(changed.changes)>0)event(db,null,collectionById(db,id)!,'DIRECTOR_COLLECTION_QUEUED',{stepId});
}
export function claimCollection(db:LocalDatabase,actor:Actor,allowed:(row:CollectionRow)=>boolean){
 return db.transaction(()=>{
  const existing=db.row<CollectionRow>("SELECT * FROM director_collections WHERE user_id=? AND status='CLAIMED'",actor.userId);
  if(existing){
   if(!existing.claimed_at||Date.now()-Date.parse(existing.claimed_at)>30*60000||!allowed(existing))reviewCollection(db,actor,existing,'CLAIM_EXPIRED_OR_REVOKED');
   // Never redispatch a claimed job: external execution might already have begun.
   return {job:null};
  }
  // One physical executor per user; invalid queue heads do not strand other stores.
  const candidates=db.rows<CollectionRow>("SELECT * FROM director_collections WHERE user_id=? AND status='QUEUED' ORDER BY created_at,id LIMIT 20",actor.userId);
  for(const row of candidates){
   if(!allowed(row)){reviewCollection(db,actor,row,'POLICY_REVOKED');continue;}
   db.db.prepare("UPDATE director_collections SET status='CLAIMED',claimed_at=? WHERE id=? AND status='QUEUED'").run(now(),row.id);
   event(db,actor,row,'DIRECTOR_COLLECTION_CLAIMED',{});
   return {job:{id:row.id,accountId:row.account_id,url:row.url,goal:'LISTINGS' as const}};
  }
  return {job:null};
 });
}
export function reviewCollection(db:LocalDatabase,actor:Actor|null,row:CollectionRow,reason:string){
 const changed=db.db.prepare("UPDATE director_collections SET status='REVIEW',reason=?,finished_at=? WHERE id=? AND status IN ('QUEUED','CLAIMED')").run(reason,now(),row.id);
 if(Number(changed.changes)>0)event(db,actor,row,'DIRECTOR_COLLECTION_REVIEW',{reason});
}
export function captureKeyFor(row:CollectionRow,pageKind:string,filterSignature:string){return createHash('sha256').update(JSON.stringify([row.id,row.account_id,row.url,pageKind,filterSignature])).digest('hex');}
export function collectionAnalysisInput(db:LocalDatabase,row:CollectionRow){
 const plan=db.row<{agents_json:string;days:number}>('SELECT agents_json,days FROM director_plans WHERE id=?',row.plan_id);
 const step=db.row<{listing_id:string}>('SELECT listing_id FROM director_plan_steps WHERE id=? AND plan_id=?',row.step_id,row.plan_id);
 if(!plan||!step)throw Error('contexto do plano indisponível');
 return {accountId:row.account_id,listingId:step.listing_id,days:plan.days,agents:z.array(z.enum(AGENT_KEYS)).min(1).max(14).parse(JSON.parse(plan.agents_json))};
}
export function reconcileCollection(db:LocalDatabase,actor:Actor,row:CollectionRow,captureKey:string,snapshotId:string,result:unknown){
 const input=collectionAnalysisInput(db,row);
 if(!scopedReceipt(result,input.accountId,input.listingId))throw Error('recibo da coleta fora do escopo ou inválido');
 db.db.prepare("UPDATE director_collections SET status='RECONCILED',capture_key=?,snapshot_id=?,result_json=?,finished_at=? WHERE id=? AND status='CLAIMED'").run(captureKey,snapshotId,JSON.stringify(result),now(),row.id);
 event(db,actor,row,'DIRECTOR_COLLECTION_RECONCILED',{captureKey,snapshotId,stepId:row.step_id});
}
