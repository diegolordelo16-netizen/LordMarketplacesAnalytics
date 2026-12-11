import type {LocalDatabase} from '../db/database';

export const AUTONOMOUS_LOCAL_DAILY_LIMIT=5;
export const AUTONOMOUS_LAYOUT_REVIEW_LIMIT=3;
type Usage={attempts:number;today:number;inconclusive:number;elapsedMs:number};
const iso=(n:number)=>new Date(n).toISOString();
/** Audit entries for the existing Qwen advisor put accountId in after_json, not
 * necessarily in audit_log.account_id. Join the trusted job AND owner/account.
 * Count a reserved attempt even if inference crashed. Never count an advice as
 * commercial evidence or assume its hint is correct. Identical durations are
 * counted once per job; conflicting valid durations contribute zero rather than
 * reporting a guessed elapsed time. */
export function missionModelUsage(db:LocalDatabase,userId:string,accountId:string,now=Date.now()):Usage{
 const today=iso(now).slice(0,10)+'T00:00:00.000Z';
 const row=db.row<Usage>(`WITH scoped AS (
 SELECT DISTINCT c.id FROM autonomous_missions m JOIN autonomous_mission_batches b ON b.mission_id=m.id
 JOIN director_collections c ON c.plan_id=b.plan_id AND c.user_id=m.user_id AND c.account_id=m.account_id
 WHERE m.user_id=? AND m.account_id=?
 ), events AS (
 SELECT a.entity_id,a.action,a.at,CASE WHEN json_valid(a.after_json) THEN a.after_json ELSE '{}' END detail
 FROM audit_log a JOIN scoped s ON s.id=a.entity_id
 WHERE a.action IN ('DIRECTOR_QWEN_ATTEMPT','DIRECTOR_QWEN_ADVICE') AND a.at<=?
 ), filtered AS (
 SELECT * FROM events WHERE json_extract(detail,'$.accountId')=?
 ), durations AS (
 SELECT entity_id, CASE WHEN MIN(json_extract(detail,'$.elapsedMs'))=MAX(json_extract(detail,'$.elapsedMs')) THEN MAX(json_extract(detail,'$.elapsedMs')) ELSE 0 END duration
 FROM filtered WHERE action='DIRECTOR_QWEN_ADVICE' AND json_extract(detail,'$.attempted')=1 AND typeof(json_extract(detail,'$.elapsedMs')) IN ('integer','real') AND json_extract(detail,'$.elapsedMs')>=0
 GROUP BY entity_id
 ) SELECT COUNT(DISTINCT CASE WHEN action='DIRECTOR_QWEN_ATTEMPT' THEN entity_id END) attempts,
 COUNT(DISTINCT CASE WHEN action='DIRECTOR_QWEN_ATTEMPT' AND at>=? THEN entity_id END) today,
 COUNT(DISTINCT CASE WHEN action='DIRECTOR_QWEN_ADVICE' AND json_extract(detail,'$.attempted')=1 AND json_extract(detail,'$.state')='INCONCLUSIVE' THEN entity_id END) inconclusive,
 COALESCE((SELECT SUM(duration) FROM durations),0) elapsedMs
 FROM filtered`,userId,accountId,iso(now),accountId,today);
 return row??{attempts:0,today:0,inconclusive:0,elapsedMs:0};
}
export function chooseLocalAdvisor(today:number,layoutFailures:number){
 if(today>=AUTONOMOUS_LOCAL_DAILY_LIMIT)return 'DAILY_LOCAL_LIMIT' as const;
 if(layoutFailures>=AUTONOMOUS_LAYOUT_REVIEW_LIMIT)return 'HISTORY_REVIEW' as const;
 return 'ELIGIBLE' as const;
}
/** Only recurring mission jobs are subject to this additional conservative gate.
 * Repeated inconclusive local advice under the same visual policy/layout leads
 * to review, not an external fallback. Old revision records do not penalize new models.
 * The existing per-job attempt reservation still applies. */
export function missionAdvisorGate(db:LocalDatabase,jobId:string,userId:string,accountId:string,layoutHash:string,visualRevision:string,now=Date.now()){
 if(!db.row(`SELECT 1 FROM director_collections c JOIN autonomous_mission_batches b ON b.plan_id=c.plan_id JOIN autonomous_missions m ON m.id=b.mission_id WHERE c.id=? AND c.user_id=? AND c.account_id=? AND m.user_id=c.user_id AND m.account_id=c.account_id`,jobId,userId,accountId))return 'ELIGIBLE' as const;
 const usage=missionModelUsage(db,userId,accountId,now);
 const failures=db.row<{n:number}>(`SELECT COUNT(DISTINCT c.id) n FROM autonomous_missions m
 JOIN autonomous_mission_batches b ON b.mission_id=m.id JOIN director_collections c ON c.plan_id=b.plan_id AND c.user_id=m.user_id AND c.account_id=m.account_id
 JOIN audit_log a ON a.entity_id=c.id AND a.action='DIRECTOR_QWEN_ADVICE'
 WHERE m.user_id=? AND m.account_id=? AND c.id<>? AND a.at>=? AND a.at<=?
 AND CASE WHEN json_valid(a.after_json) THEN json_extract(a.after_json,'$.accountId')=? AND json_extract(a.after_json,'$.layoutHash')=? AND json_extract(a.after_json,'$.visualRevision')=? AND json_extract(a.after_json,'$.attempted')=1 AND json_extract(a.after_json,'$.state')='INCONCLUSIVE' ELSE 0 END`,userId,accountId,jobId,iso(now-7*86400000),iso(now),accountId,layoutHash,visualRevision)?.n??0;
 return chooseLocalAdvisor(usage.today,failures);
}
