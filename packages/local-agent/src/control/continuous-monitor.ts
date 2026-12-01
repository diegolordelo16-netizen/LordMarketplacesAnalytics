import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import type {SecretStore} from '../security/secrets';
import {systemHealth,healthThresholdSchema,defaultHealthThresholds} from './system-health';
import {auditCheckpointSchema,createAuditCheckpoint,verifyAuditCheckpoint} from './audit-checkpoint';

export const monitorSchema=z.object({
 enabled:z.boolean(),intervalMinutes:z.number().int().min(5).max(1440),
 retainRuns:z.number().int().min(10).max(1000),
 verifyDatabase:z.boolean(),verifyAudit:z.boolean(),
}).strict();
export type MonitorPolicy=z.infer<typeof monitorSchema>;
export const defaultMonitor=():MonitorPolicy=>({enabled:false,intervalMinutes:60,retainRuns:100,verifyDatabase:false,verifyAudit:false});
const configSchema=z.object({revision:z.string().uuid(),policy:monitorSchema,updatedBy:z.string().min(1)}).strict();
export function readMonitor(db:LocalDatabase){
 const row=db.row<{value_json:string}>("SELECT value_json FROM settings WHERE key='lord_control:monitor'");
 return row?configSchema.parse(JSON.parse(row.value_json)):{revision:null,policy:defaultMonitor(),updatedBy:null};
}
export function monitorStatus(db:LocalDatabase){
 const config=readMonitor(db);
 const last=db.row<{id:number;at:string;status:string;report_json:string}>('SELECT id,at,status,report_json FROM control_monitor_runs ORDER BY id DESC LIMIT 1');
 return {...config,last:last?{id:last.id,at:last.at,status:last.status,report:JSON.parse(last.report_json)}:null};
}
/** Caller verifies authorization of the schedule owner. No remote repair or write. */
export function runMonitor(db:LocalDatabase,secrets:SecretStore,source:'MANUAL'|'SCHEDULED',actor:string,now=new Date(),correlationId:string|null=null){
 return db.transaction(()=>{
  const config=readMonitor(db),at=now.toISOString();
  if(source==='SCHEDULED'){
   if(!config.policy.enabled||config.updatedBy!==actor)return {ran:false as const,reason:'DISABLED_OR_CHANGED'};
   const last=db.row<{at:string}>("SELECT at FROM control_monitor_runs WHERE source='SCHEDULED' ORDER BY id DESC LIMIT 1");
   if(last&&now.getTime()-Date.parse(last.at)<config.policy.intervalMinutes*60000)return {ran:false as const,reason:'NOT_DUE'};
  }
  const thresholdsRow=db.row<{value_json:string}>("SELECT value_json FROM settings WHERE key='lord_control:health'");
  const thresholds=thresholdsRow?z.object({thresholds:healthThresholdSchema}).parse(JSON.parse(thresholdsRow.value_json)).thresholds:defaultHealthThresholds();
  const health=systemHealth(db,thresholds,config.policy.verifyDatabase,now);
  let audit:{status:string;throughId:number|null;detail:string}={status:'NOT_CHECKED',throughId:null,detail:'Verificação automática não habilitada.'};
  if(config.policy.verifyAudit){
   const anchor=db.row<{value_json:string}>("SELECT value_json FROM settings WHERE key='lord_control:audit_monitor_anchor'");
   try{
    const old=anchor?auditCheckpointSchema.parse(JSON.parse(anchor.value_json)):null;
    const previousSeal=db.row<{id:number}>("SELECT id FROM audit_log WHERE action='CONTROL_MONITOR_RUN' AND json_extract(after_json,'$.throughId') IS NOT NULL LIMIT 1");
    if(!old&&previousSeal){audit={status:'CRITICAL',throughId:null,detail:'Selo anterior ausente; restaure a evidência externa antes de prosseguir.'};}
    else {
    const checked=old?verifyAuditCheckpoint(db,secrets,old):null;
    if(checked&&!checked.valid){
     audit={status:'CRITICAL',throughId:old!.throughId,detail:checked.reason};
    }else{
     const next=createAuditCheckpoint(db,secrets,'local_monitor');
     db.db.prepare("INSERT INTO settings(key,value_json,updated_at,updated_by) VALUES('lord_control:audit_monitor_anchor',?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at,updated_by=excluded.updated_by").run(JSON.stringify(next),at,actor);
     audit={status:old?'OK':'BASELINE_CREATED',throughId:next.throughId,detail:old?'Prefixo anterior verificado; novo selo local criado.':'Primeiro selo local; não comprova integridade anterior.'};
    }
    }
   }catch{
    audit={status:'WARNING',throughId:null,detail:'Não foi possível verificar ou ampliar o selo; preserve a evidência e confira o limite de eventos.'};
   }
  }
  const status=health.overall==='CRITICAL'||audit.status==='CRITICAL'?'CRITICAL':health.overall==='WARNING'||audit.status==='WARNING'?'WARNING':'NO_DETECTED_ISSUES';
  const report={health,audit,source,initiatorUserId:actor,technicalExecutor:source==='SCHEDULED'?'local_monitor':null};
  const row=db.db.prepare('INSERT INTO control_monitor_runs(at,source,initiator_user_id,policy_revision,status,report_json) VALUES(?,?,?,?,?,?)').run(at,source,actor,config.revision,status,JSON.stringify(report));
  const id=Number(row.lastInsertRowid);
  db.db.prepare('DELETE FROM control_monitor_runs WHERE id IN (SELECT id FROM control_monitor_runs ORDER BY id DESC LIMIT -1 OFFSET ?)').run(config.policy.retainRuns);
  db.db.prepare('INSERT INTO audit_log(at,actor_user_id,actor_role,action,entity,entity_id,result,after_json,correlation_id) VALUES(?,?,?,?,?,?,?,?,?)').run(at,source==='MANUAL'?actor:null,source==='MANUAL'?'super_admin':null,'CONTROL_MONITOR_RUN','monitor',String(id),status,JSON.stringify({source,initiatorUserId:actor,technicalExecutor:report.technicalExecutor,auditStatus:audit.status,throughId:audit.throughId}),correlationId);
  return {ran:true as const,id,at,status,report};
 });
}
