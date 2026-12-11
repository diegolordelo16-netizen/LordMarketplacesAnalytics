import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
export const healthThresholdSchema=z.object({staleMinutes:z.number().int().min(5).max(1440),failureWindowHours:z.number().int().min(1).max(168),failureLimit:z.number().int().min(1).max(10000),rssLimitMb:z.number().int().min(64).max(65536)}).strict();
export type HealthThresholds=z.infer<typeof healthThresholdSchema>;
export const defaultHealthThresholds=():HealthThresholds=>({staleMinutes:30,failureWindowHours:24,failureLimit:20,rssLimitMb:1024});
export function systemHealth(db:LocalDatabase,thresholds:HealthThresholds,integrity:boolean,now=new Date()){
 const nowIso=now.toISOString(),cutoff=new Date(now.getTime()-thresholds.staleMinutes*60000).toISOString(),failureSince=new Date(now.getTime()-thresholds.failureWindowHours*3600000).toISOString();
 const checks:Array<{key:string;status:'OK'|'WARNING'|'CRITICAL'|'NOT_CHECKED';value:number|string|null;detail:string}>=[];
 const add=(key:string,n:number,warning:number,detail:string)=>checks.push({key,status:n>=warning?'WARNING':'OK',value:n,detail});
 const count=(sql:string,...params:unknown[])=>Number(db.row<{n:number}>(sql,...params)?.n??0);
 // Only fixed diagnostic reason codes; never return raw exception messages,
 // request payloads, tokens, or customer/account details.
 const ipcWhere="action='IPC_COMMAND' AND at>=? AND at<=? AND result IN ('FAILED','DENIED')";
 const ipcCounts=db.rows<{result:string;n:number}>(`SELECT result,COUNT(*) n FROM audit_log WHERE ${ipcWhere} GROUP BY result`,failureSince,nowIso);
 const ipcReason="CASE WHEN reason IN ('SESSION_REQUIRED','NO_PERMISSION_POLICY','ROLE_PERMISSION','EMERGENCY_STOP','VALIDATION_ERROR','HANDLER_ERROR') THEN reason WHEN reason IS NULL AND result='FAILED' THEN 'HANDLER_REPORTED_FAILURE' ELSE 'UNCLASSIFIED' END";
 const ipcByCommand=db.rows<{method:string;result:string;reason:string;count:number;lastAt:string}>(`SELECT entity_id method,result,${ipcReason} reason,COUNT(*) count,MAX(at) lastAt FROM audit_log WHERE ${ipcWhere} GROUP BY entity_id,result,3 ORDER BY count DESC,method,result,3 LIMIT 100`,failureSince,nowIso);
 const ipcRecent=db.rows<{method:string;result:string;reason:string;at:string}>(`SELECT entity_id method,result,${ipcReason} reason,at FROM audit_log WHERE ${ipcWhere} ORDER BY at DESC,id DESC LIMIT 100`,failureSince,nowIso);
 const ipcDiagnostics={from:failureSince,to:nowIso,failed:ipcCounts.find(x=>x.result==='FAILED')?.n??0,denied:ipcCounts.find(x=>x.result==='DENIED')?.n??0,byCommand:ipcByCommand,recent:ipcRecent,limit:100,scope:'LOCAL_AUDITED_COMMANDS_ONLY'};
 const rss=Math.round(process.memoryUsage().rss/1048576);
 add('memory_rss_mb',rss,thresholds.rssLimitMb,'Memória residente do serviço; não mede consumo total do computador.');
 add('ipc_failures',count("SELECT COUNT(*) n FROM audit_log WHERE action='IPC_COMMAND' AND result='FAILED' AND at>=? AND at<=?",failureSince,nowIso),thresholds.failureLimit,'Falhas de comandos no intervalo móvel configurado.');
 add('expired_campaign_claims',count("SELECT COUNT(*) n FROM campaign_budget_executions WHERE status='CLAIMED' AND expires_at<=?",nowIso),1,'Autorizações expiradas: não repetir; reconciliar com leitura independente.');
 add('expired_listing_claims',count("SELECT COUNT(*) n FROM listing_browser_executions WHERE status='CLAIMED' AND expires_at<=?",nowIso),1,'Autorizações expiradas de anúncios: reconciliação necessária.');
 add('uncertain_api_writes',count("SELECT COUNT(*) n FROM listing_api_executions WHERE status='NEEDS_VERIFICATION' OR (status='DISPATCHED' AND updated_at<=?)",cutoff),1,'Resultado remoto incerto: não repetir a gravação.');
 add('uncertain_publish',count("SELECT COUNT(*) n FROM task_publish_approvals WHERE status='NEEDS_VERIFICATION' OR (status='EXECUTING' AND execution_started_at<=?)",cutoff),1,'Publicação pendente de verificação.');
 add('stale_sync',count("SELECT COUNT(*) n FROM sync_batch_accounts WHERE status='RUNNING' AND COALESCE(progress_updated_at,started_at)<=?",cutoff),1,'Coleta sem progresso recente; use recuperação existente.');
 add('overdue_schedules',count("SELECT COUNT(*) n FROM analysis_schedules WHERE enabled=1 AND next_run_at<=?",cutoff)+count("SELECT COUNT(*) n FROM report_schedules WHERE enabled=1 AND next_run_at<=?",cutoff)+count("SELECT COUNT(*) n FROM sync_schedules WHERE enabled=1 AND next_run_at<=?",cutoff),1,'Agendamentos vencidos além da tolerância; pausa pode ser intencional.');
 const latest=db.row<{at:string|null}>('SELECT MAX(captured_at) at FROM listing_snapshots')?.at??null;
 checks.push({key:'last_listing_capture',status:latest?'OK':'NOT_CHECKED',value:latest,detail:'Última captura registrada, não comprova cobertura nem disponibilidade atual.'});
 if(integrity){
   const result=db.db.prepare('PRAGMA quick_check(1)').all() as Array<Record<string,unknown>>;
   const valid=result.length===1&&Object.values(result[0]??{})[0]==='ok';
   const fk=db.db.prepare('PRAGMA foreign_key_check').get();
   checks.push({key:'sqlite_integrity',status:valid&&!fk?'OK':'CRITICAL',value:valid&&!fk?'ok':'falha',detail:'Quick check e primeira violação de chave estrangeira; nenhuma reparação automática.'});
 }else checks.push({key:'sqlite_integrity',status:'NOT_CHECKED',value:null,detail:'Solicite verificação explícita de integridade.'});
 return {generatedAt:nowIso,uptimeSeconds:Math.floor(process.uptime()),thresholds,checks,ipcDiagnostics,overall:checks.some(c=>c.status==='CRITICAL')?'CRITICAL':checks.some(c=>c.status==='WARNING')?'WARNING':'NO_DETECTED_ISSUES',externalConnectivityVerified:false,automaticRepairPerformed:false};
}
