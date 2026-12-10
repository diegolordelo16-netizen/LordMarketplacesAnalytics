import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {getDirectorPolicy} from './director-plans';
type Actor=Parameters<typeof getDirectorPolicy>[1];
const account=z.string().min(1).max(200),uuid=z.string().uuid();
export const rememberSchema=z.object({action:z.literal('REMEMBER'),accountId:account,noteId:uuid,expectedRevision:uuid.nullable(),category:z.enum(['GOAL','CONSTRAINT','OBSERVATION']),body:z.string().trim().min(1).max(500),confirmed:z.literal(true)}).strict();
export const forgetSchema=z.object({action:z.literal('FORGET'),accountId:account,noteId:uuid,expectedRevision:uuid,confirmed:z.literal(true)}).strict();
type Note={id:string;category:string;body:string;revision:string;updatedAt:string};
const nowIso=()=>new Date().toISOString();
export function readAutonomousContext(db:LocalDatabase,actor:Actor,accountId:string){
 getDirectorPolicy(db,actor,accountId);
 return db.rows<Note>('SELECT id,category,body,revision,updated_at updatedAt FROM autonomous_context_notes WHERE user_id=? AND account_id=? ORDER BY updated_at DESC,id LIMIT 100',actor.userId,accountId);
}
/** Explicitly confirmed notes are inert local text, not instructions, model prompts or authority. */
export function updateAutonomousContext(db:LocalDatabase,actor:Actor,raw:unknown){
 const i=z.discriminatedUnion('action',[rememberSchema,forgetSchema]).parse(raw);
 return db.transaction(()=>{
  getDirectorPolicy(db,actor,i.accountId);
  const prior=db.row<{revision:string;user_id:string;account_id:string}>('SELECT revision,user_id,account_id FROM autonomous_context_notes WHERE id=?',i.noteId);
  if(prior&&(prior.user_id!==actor.userId||prior.account_id!==i.accountId))throw Error('memória indisponível');
  if((prior?.revision??null)!==i.expectedRevision)throw Error('revisão da memória alterada');
  const at=nowIso();
  if(i.action==='FORGET'){
   db.db.prepare('DELETE FROM autonomous_context_notes WHERE id=? AND user_id=? AND account_id=?').run(i.noteId,actor.userId,i.accountId);
  }else{
   if(!prior&&(db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_context_notes WHERE user_id=? AND account_id=?',actor.userId,i.accountId)?.n??0)>=100)throw Error('limite de memórias atingido');
   db.db.prepare('INSERT INTO autonomous_context_notes(id,user_id,account_id,category,body,created_at,updated_at,revision) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category=excluded.category,body=excluded.body,updated_at=excluded.updated_at,revision=excluded.revision').run(i.noteId,actor.userId,i.accountId,i.category,i.body,at,at,randomUUID());
  }
  // Never copy the note body into the audit trail, provider prompts, or logs.
  db.db.prepare('INSERT INTO audit_log(at,actor_user_id,actor_role,action,entity,entity_id,account_id,result,after_json,correlation_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(at,actor.userId,actor.role,'AUTONOMOUS_CONTEXT_'+i.action,'autonomous_context',i.noteId,i.accountId,'OK',JSON.stringify({explicit:true}),actor.correlationId??randomUUID());
  return readAutonomousContext(db,actor,i.accountId);
 });
}
const observedSchema=z.object({
 ok:z.literal(true),listingCount:z.literal(1),analyses:z.array(z.object({
  accountId:account,listingId:account,directorPriority:z.object({
   tier:z.enum(['PROTECT_MARGIN','PROTECT_STOCK','COLLECT_EVIDENCE','RECONCILE_FINANCE','REVIEW_RECOMMENDATIONS','NO_ACTION']),
   evidence:z.object({snapshotId:z.string().nullable(),capturedAt:z.string().nullable(),windowVerified:z.boolean(),confidence:z.number().min(0).max(1)}),
   historical:z.object({status:z.string(),profitCents:z.number().int().nullable()}),
   stockDays:z.number().nonnegative().nullable(),
  })
 })).length(1)
});
type EvidenceRow={mission_id:string;plan_id:string;step_id:string;listing_id:string;result_json:string|null;completed_at:string};
/** Derived from the latest completed mission step per listing. No estimated gains. */
export function missionOpportunities(db:LocalDatabase,actor:Actor,accountId:string,now=Date.now(),scope?:{missionId:string;slot:string}){
 getDirectorPolicy(db,actor,accountId);
 const rows=db.rows<EvidenceRow>(`WITH scoped AS (
 SELECT m.id mission_id,p.id plan_id,s.id step_id,s.listing_id,s.result_json,s.completed_at
 FROM autonomous_missions m JOIN autonomous_mission_batches b ON b.mission_id=m.id
 JOIN director_plans p ON p.id=b.plan_id AND p.user_id=m.user_id AND p.account_id=m.account_id
 JOIN director_plan_steps s ON s.plan_id=p.id
 WHERE m.user_id=? AND m.account_id=? AND s.status='COMPLETED' AND (? IS NULL OR m.id=?) AND (? IS NULL OR b.slot=?)
 ), observations AS (
 SELECT mission_id,plan_id,step_id,listing_id,result_json,completed_at,0 source_order FROM scoped
 UNION ALL
 SELECT s.mission_id,s.plan_id,s.step_id,s.listing_id,c.result_json,c.finished_at,1
 FROM scoped s JOIN director_collections c ON c.plan_id=s.plan_id AND c.step_id=s.step_id
 JOIN listing_snapshots snap ON snap.id=c.snapshot_id AND snap.account_id=c.account_id AND snap.listing_id=s.listing_id
 WHERE c.user_id=? AND c.account_id=? AND c.status='RECONCILED' AND c.finished_at IS NOT NULL
 ), ranked AS (
 SELECT *,ROW_NUMBER() OVER(PARTITION BY listing_id ORDER BY completed_at DESC,source_order DESC,step_id DESC) rn FROM observations
 ) SELECT * FROM ranked WHERE rn=1 ORDER BY completed_at DESC LIMIT 100`,actor.userId,accountId,scope?.missionId??null,scope?.missionId??null,scope?.slot??null,scope?.slot??null,actor.userId,accountId);
 return rows.flatMap(row=>{
  if(row.result_json===null)return [];
  let decoded:unknown;try{decoded=JSON.parse(row.result_json);}catch{return [];}
  const checked=observedSchema.safeParse(decoded);
  if(!checked.success)return [];
  const a=checked.data.analyses[0]!;
  if(a.accountId!==accountId||a.listingId!==row.listing_id)return [];
  const p=a.directorPriority,e=p.evidence,age=now-Date.parse(e.capturedAt??'');
  const evidenceCurrent=e.windowVerified&&e.confidence>=0.7&&!!e.snapshotId&&Number.isFinite(age)&&age>=0&&age<=7*86400000&&!!db.row(`SELECT s.id FROM listing_snapshots s
 WHERE s.id=? AND s.account_id=? AND s.listing_id=? AND s.captured_at=? AND s.source_class='A_PRIMARY_UI'
 AND EXISTS(SELECT 1 FROM capture_receipts r WHERE r.account_id=s.account_id AND r.method='capture.ingest' AND r.capture_key=CASE WHEN json_valid(s.evidence_json) THEN json_extract(s.evidence_json,'$.receiptCaptureKey') ELSE NULL END)
 AND NOT EXISTS(SELECT 1 FROM listing_snapshots newer WHERE newer.account_id=s.account_id AND newer.listing_id=s.listing_id AND (newer.captured_at>s.captured_at OR newer.captured_at=s.captured_at AND newer.id>s.id))`,e.snapshotId,accountId,a.listingId,e.capturedAt);
  const tier=p.tier;
  if(tier==='NO_ACTION'&&evidenceCurrent)return [];
  if(!['PROTECT_MARGIN','PROTECT_STOCK','COLLECT_EVIDENCE','RECONCILE_FINANCE','REVIEW_RECOMMENDATIONS','NO_ACTION'].includes(tier))return [];
  const margin=evidenceCurrent&&tier==='PROTECT_MARGIN'&&p.historical.status==='RECONCILED'&&p.historical.profitCents!==null&&p.historical.profitCents<0?p.historical.profitCents:null;
  const stock=evidenceCurrent&&tier==='PROTECT_STOCK'&&p.stockDays!==null&&p.stockDays<7?p.stockDays:null;
  const qualified=margin!==null||stock!==null;
  const reviewTier=qualified?tier:tier==='RECONCILE_FINANCE'?'RECONCILE_FINANCE':evidenceCurrent&&tier==='REVIEW_RECOMMENDATIONS'?'REVIEW_RECOMMENDATIONS':'COLLECT_EVIDENCE';
  return [{missionId:row.mission_id,planId:row.plan_id,stepId:row.step_id,listingId:a.listingId,tier:reviewTier,observedProfitCents:margin,observedStockDays:stock,snapshotId:evidenceCurrent?e.snapshotId:null,observedAt:evidenceCurrent?e.capturedAt:null,requiresHumanReview:true,projectedGainCents:null}];
 }).sort((a,b)=>['PROTECT_MARGIN','PROTECT_STOCK','COLLECT_EVIDENCE','RECONCILE_FINANCE','REVIEW_RECOMMENDATIONS'].indexOf(a.tier)-['PROTECT_MARGIN','PROTECT_STOCK','COLLECT_EVIDENCE','RECONCILE_FINANCE','REVIEW_RECOMMENDATIONS'].indexOf(b.tier));
}
// Operational events are recorded by the actual executor, never by opening a panel.
type AlertRow={id:string;at:string;after_json:string};
const alertSchema=z.object({listingId:account,planId:uuid,stepId:uuid,tier:z.enum(['PROTECT_MARGIN','PROTECT_STOCK','COLLECT_EVIDENCE','RECONCILE_FINANCE','REVIEW_RECOMMENDATIONS']),snapshotId:z.string().nullable(),observedAt:z.string().nullable(),observedProfitCents:z.number().int().nullable(),observedStockDays:z.number().nonnegative().nullable(),initiatorUserId:account}).strict();
export function recordMissionAlert(db:LocalDatabase,actor:Actor,accountId:string,planId:string,stepId:string){
 return db.transaction(()=>{
  const scope=db.row<{mission_id:string;slot:string}>(`SELECT m.id mission_id,b.slot FROM autonomous_mission_batches b JOIN autonomous_missions m ON m.id=b.mission_id JOIN director_plans p ON p.id=b.plan_id AND p.account_id=m.account_id AND p.user_id=m.user_id JOIN director_plan_steps s ON s.plan_id=p.id WHERE p.id=? AND s.id=? AND m.user_id=? AND m.account_id=? AND s.status='COMPLETED'`,planId,stepId,actor.userId,accountId);
  if(!scope)return false;
  const current=missionOpportunities(db,actor,accountId,Date.now(),{missionId:scope.mission_id,slot:scope.slot}).find(o=>o.planId===planId&&o.stepId===stepId);
  if(!current)return false;
  if(!db.row("SELECT id FROM listings WHERE id=? AND account_id=? AND status<>'CLOSED'",current.listingId,accountId))return false;
  const detail=alertSchema.parse({listingId:current.listingId,planId,stepId,tier:current.tier,snapshotId:current.snapshotId,observedAt:current.observedAt,observedProfitCents:current.observedProfitCents,observedStockDays:current.observedStockDays,initiatorUserId:actor.userId});
  const prior=db.row<AlertRow>(`SELECT id,at,after_json FROM audit_log WHERE action='AUTONOMOUS_ALERT_OBSERVED' AND account_id=? AND entity_id=? AND json_extract(CASE WHEN json_valid(after_json) THEN after_json ELSE '{}' END,'$.initiatorUserId')=? ORDER BY at DESC,rowid DESC LIMIT 1`,accountId,detail.listingId,actor.userId);
  if(prior){try{const prev=alertSchema.parse(JSON.parse(prior.after_json));if(prev.tier===detail.tier&&prev.snapshotId===detail.snapshotId&&prev.observedProfitCents===detail.observedProfitCents&&prev.observedStockDays===detail.observedStockDays)return false;}catch{/* Invalid historical event never becomes evidence. */}}
  db.db.prepare('INSERT INTO audit_log(at,actor_user_id,actor_role,action,entity,entity_id,account_id,result,after_json,correlation_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(nowIso(),actor.technicalExecutor?null:actor.userId,actor.technicalExecutor?null:actor.role,'AUTONOMOUS_ALERT_OBSERVED','autonomous_alert',detail.listingId,accountId,'OK',JSON.stringify(detail),actor.correlationId??randomUUID());
  return true;
 });
}
export function missionAlertHistory(db:LocalDatabase,actor:Actor,accountId:string){
 getDirectorPolicy(db,actor,accountId);
 return db.rows<AlertRow>(`SELECT id,at,after_json FROM audit_log WHERE action='AUTONOMOUS_ALERT_OBSERVED' AND account_id=? AND json_extract(CASE WHEN json_valid(after_json) THEN after_json ELSE '{}' END,'$.initiatorUserId')=? ORDER BY at DESC,rowid DESC LIMIT 50`,accountId,actor.userId).flatMap(row=>{
  try{const d=alertSchema.parse(JSON.parse(row.after_json));return [{id:row.id,detectedAt:row.at,...d,historical:true as const,requiresHumanReview:true as const}];}catch{return [];}
 });
}
const lessons:Record<string,string>={RECEIPT_REVIEW:'Inspecionar os recibos ausentes ou inválidos; preservar o histórico e não repetir etapas automaticamente.',BROWSER_ROUTE_UNAVAILABLE:'Verifique a sessão e registre uma rota de leitura autorizada antes de criar nova missão.',OWNER_REVOKED:'Revalidar permissão do responsável; não tentar novamente automaticamente.',POLICY_OR_DISPATCH_FAILED:'Conferir revisão, anúncios e limites antes de autorizar nova missão.',PLAN_REVIEW:'Revisar plano e recibos antes de criar outra missão.'};
export function missionLessons(db:LocalDatabase,actor:Actor,accountId:string){
 getDirectorPolicy(db,actor,accountId);
 const rows=db.rows<{reason:string;count:number;lastAt:string}>(`SELECT json_extract(a.after_json,'$.reason') reason,COUNT(*) count,MAX(a.at) lastAt
 FROM audit_log a JOIN autonomous_missions m ON m.id=a.entity_id AND m.account_id=a.account_id
 WHERE a.action='AUTONOMOUS_MISSION_PAUSED' AND m.user_id=? AND m.account_id=?
 GROUP BY reason ORDER BY lastAt DESC LIMIT 20`,actor.userId,accountId);
 return rows.filter(r=>Object.hasOwn(lessons,r.reason)).map(r=>({...r,nextReview:lessons[r.reason],automaticRetry:false}));
}
/** Fixed diagnostic briefs from scoped audit records. These are hypotheses
 * for engineering review, never source code or permission to patch. */
export function missionEngineeringBriefs(db:LocalDatabase,actor:Actor,accountId:string){
 const definitions={
  RECEIPT_REVIEW:{module:'packages/local-agent/src/ai/director-plans.ts',symptom:'Recibo ausente ou inválido registrado; investigar a origem antes de corrigir.',regression:'Reproduzir recibo nulo, ausente e de outra loja; preservar recibos válidos e impedir repetição.'},
  BROWSER_ROUTE_UNAVAILABLE:{module:'packages/local-agent/src/ai/autonomous-store.ts',symptom:'Rota autorizada indisponível; investigar sessão e evidência, sem presumir defeito no código.',regression:'Reproduzir rota ausente e recuperação com recibo novo; rejeitar rota antiga e outra loja.'}
 } as const;
 const briefs:Array<{reason:string;count:number;lastAt:string;module:string;symptom:string;regression:string;requiresReview:true}>=missionLessons(db,actor,accountId).flatMap(l=>{const d=definitions[l.reason as keyof typeof definitions];return d?[{reason:l.reason,count:l.count,lastAt:l.lastAt,...d,requiresReview:true as const}]:[];});
 const recovered=db.row<{count:number;lastAt:string}>(`SELECT COUNT(*) count,MAX(a.at) lastAt FROM audit_log a JOIN director_plan_steps s ON s.id=a.entity_id JOIN director_plans p ON p.id=s.plan_id AND p.account_id=a.account_id JOIN autonomous_mission_batches b ON b.plan_id=p.id JOIN autonomous_missions m ON m.id=b.mission_id AND m.user_id=p.user_id AND m.account_id=p.account_id WHERE a.action='AUTONOMOUS_WORKER_RECOVERED' AND a.result='OK' AND m.user_id=? AND m.account_id=? AND json_extract(CASE WHEN json_valid(a.after_json) THEN a.after_json ELSE '{}' END,'$.initiatorUserId')=m.user_id`,actor.userId,accountId);
 if(recovered?.count)briefs.push({reason:'WORKER_RECOVERED',count:recovered.count,lastAt:recovered.lastAt,module:'packages/local-agent/src/ai/parallel-specialists.ts',symptom:'Worker indisponível; recuperação sequencial confirmada. Investigar infraestrutura, não presumir defeito de código.',regression:'Testar worker ausente, recibo único, reinício e ausência de chamadas externas.',requiresReview:true});
 return briefs;
}
/** Built-in declarative skill templates. No generated scripts, permissions or implicit activation. */
export const autonomousSkills=[
 {id:'DAILY_REVIEW',title:'Revisão diária da loja',days:30,cadenceMinutes:1440},
 {id:'STOCK_REVIEW',title:'Revisão de estoque',days:7,cadenceMinutes:360},
 {id:'WEEKLY_REVIEW',title:'Revisão comercial semanal',days:30,cadenceMinutes:10080},
] as const;
