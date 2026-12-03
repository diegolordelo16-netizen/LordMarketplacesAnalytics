import { randomUUID } from 'node:crypto';
import { parseCsvText } from '../importers/tabular';
import type { LocalDatabase } from '../db/database';
import { competitiveAuditCsvHeader, csvCell, withoutUnverifiedAuditRows } from './competitive-audit-report';

const newline='\r\n';
const snapshotHeader='\uFEFF'+competitiveAuditCsvHeader.map(csvCell).join(';')+newline;
const batchHeader=['lote','rodada','chave_produto',...competitiveAuditCsvHeader].map(csvCell).join(';')+newline;
const statusNotes = {
  saved: 'Planilha individual guardada nesta rodada. A profundidade da evidência consta nas linhas do anúncio.',
  not_verified: 'A tentativa encerrada nesta rodada não confirmou evidência em todas as plataformas solicitadas.',
  no_snapshot: 'A coleta foi encerrada, mas não reteve oferta própria e candidatos suficientes para exportação.',
  already_active: 'Anúncio com tarefa ativa ao iniciar o lote; dados de outro trabalho não foram reaproveitados.',
  unavailable: 'A tarefa ou sua planilha não está mais disponível; não foi reutilizado dado de outra rodada.'
} as const;

type MemberOutcome = keyof typeof statusNotes;
type BatchProduct = {id:string;external_id:string|null;title:string;marketplace:string};
type MemberRow={own_product_id:string;listing_code:string|null;title:string;marketplace:string;job_id:string|null;excluded:number;result:MemberOutcome|null;observed_at:string|null;csv:string|null;report_status:string|null};

export function createStoreBatch(db:LocalDatabase,i:{accountId:string;userId:string;now:string;cycles:number;truncated:boolean}){
  const id=randomUUID();
  db.db.prepare('INSERT INTO competitor_store_batches(id,account_id,requested_by,created_at,cycles,truncated) VALUES (?,?,?,?,?,?)')
    .run(id,i.accountId,i.userId,i.now,i.cycles,i.truncated?1:0);
  return id;
}

export function addStoreBatchMember(db:LocalDatabase,batchId:string,product:BatchProduct,jobId:string|null){
  db.db.prepare('INSERT INTO competitor_store_batch_members(id,batch_id,job_id,own_product_id,listing_code,title,marketplace,excluded) VALUES (?,?,?,?,?,?,?,?)')
    .run(randomUUID(),batchId,jobId,product.id,product.external_id,product.title,product.marketplace,jobId?0:1);
}

/** Reuse serialized and sanitized cells verbatim, including quoted newlines and escaped quotes. */
export function prefixSnapshotRecords(csv:string,prefix:string):string|null{
  if(!csv.startsWith(snapshotHeader))return null;
  const records:string[]=[];
  let quoted=false,start=snapshotHeader.length;
  for(let pos=start;pos<csv.length;pos++){
    if(csv[pos]==='"')quoted=!quoted; // Doubled quotes toggle twice, preserving the state.
    if(!quoted&&csv[pos]==='\r'&&csv[pos+1]==='\n'){
      records.push(prefix+csv.slice(start,pos+2));
      start=pos+2;pos++;
    }
  }
  return !quoted&&start===csv.length&&records.length?records.join(''):null;
}

export function sealStoreBatchRound(db:LocalDatabase,batchId:string,round:number,now:string){
  const b=db.row<{truncated:number;cycles:number}>('SELECT truncated,cycles FROM competitor_store_batches WHERE id=?',batchId);
  if(!b||round<1||round>b.cycles||db.row('SELECT id FROM competitor_store_batch_reports WHERE batch_id=? AND round=?',batchId,round))return;
  // First check readiness without loading large stored exports for incomplete rounds.
  if(db.row(`SELECT m.id FROM competitor_store_batch_members m LEFT JOIN competitor_store_batch_outcomes o ON o.member_id=m.id AND o.round=?
    WHERE m.batch_id=? AND m.excluded=0 AND m.job_id IS NOT NULL AND o.member_id IS NULL LIMIT 1`,round,batchId))return;
  const rows=db.rows<MemberRow>(`SELECT m.own_product_id,m.listing_code,m.title,m.marketplace,m.job_id,m.excluded,o.result,o.observed_at,r.csv,r.report_status
    FROM competitor_store_batch_members m JOIN competitor_store_batches b ON b.id=m.batch_id
    LEFT JOIN competitor_store_batch_outcomes o ON o.member_id=m.id AND o.round=?
    LEFT JOIN competitor_autonomous_jobs j ON j.id=m.job_id AND j.account_id=b.account_id AND j.requested_by=b.requested_by AND j.own_product_id=m.own_product_id
    LEFT JOIN competitor_autosheets r ON r.id=o.report_id AND r.job_id=j.id AND r.cycle_remaining=b.cycles-?
    WHERE m.batch_id=? ORDER BY m.own_product_id`,round,round,batchId);
  if(!rows.length)return;
  const lines=['\uFEFF'+batchHeader];
  const meta=[batchId,round,'','cobertura_lote','','','','','','','','',now,b.truncated?'limitado':'selecionado','',
    'anuncios_selecionados',rows.length,'','','','','','',b.truncated?'A seleção atingiu o limite. Há anúncios capturados fora deste lote.':'A cobertura considera os anúncios próprios ativos no catálogo capturado, não toda a loja ao vivo.'];
  lines.push(meta.map(csvCell).join(';')+newline);
  let saved=0,complete=0;
  for(const r of rows){
    const prefix=[batchId,round,r.own_product_id].map(csvCell).join(';')+';';
    const safe=r.result==='saved'&&r.csv?withoutUnverifiedAuditRows(r.csv):null;
    const data=safe?prefixSnapshotRecords(safe,prefix):null;
    const status:MemberOutcome=r.excluded?'already_active':!r.job_id?'unavailable':data?'saved':r.result==='saved'?'unavailable':r.result??'unavailable';
    const cells=['cobertura_anuncio',r.listing_code??r.own_product_id,'proprio',r.marketplace,'',r.listing_code??'','',r.title,'',r.observed_at??'',status,
      statusNotes[status],'planilha_individual','',data?r.report_status??'':'','','','','','',''];
    lines.push(prefix+cells.map(csvCell).join(';')+newline);
    if(data){lines.push(data);saved++;if(r.report_status==='generated')complete++;}
  }
  const state=!saved?'blocked':complete===rows.length&&!b.truncated?'generated':'partial';
  db.db.prepare('INSERT INTO competitor_store_batch_reports(id,batch_id,round,finished_at,status,snapshots,csv) VALUES (?,?,?,?,?,?,?)')
    .run(randomUUID(),batchId,round,now,state,saved,lines.join(''));
}

export function recordStoreBatchOutcome(db:LocalDatabase,i:{jobId:string;accountId:string;userId:string;priorRemaining:number;verified:boolean;reportId?:string;now:string}){
  const row=db.row<{member_id:string;batch_id:string;cycles:number}>(`SELECT m.id AS member_id,b.id AS batch_id,b.cycles
    FROM competitor_store_batch_members m JOIN competitor_store_batches b ON b.id=m.batch_id
    WHERE m.job_id=? AND b.account_id=? AND b.requested_by=?`,i.jobId,i.accountId,i.userId);
  if(!row)return;
  const round=row.cycles-i.priorRemaining+1;
  if(round<1||round>row.cycles)return;
  // Once that round is frozen, retries can still yield individual CSVs, but not rewrite the batch.
  if(db.row('SELECT id FROM competitor_store_batch_reports WHERE batch_id=? AND round=?',row.batch_id,round))return;
  db.db.prepare(`INSERT INTO competitor_store_batch_outcomes(member_id,round,result,report_id,observed_at) VALUES (?,?,?,?,?)
    ON CONFLICT(member_id,round) DO UPDATE SET result=excluded.result,report_id=excluded.report_id,observed_at=excluded.observed_at
    WHERE competitor_store_batch_outcomes.result='not_verified' AND excluded.result!='not_verified'`)
    .run(row.member_id,round,i.reportId?'saved':i.verified?'no_snapshot':'not_verified',i.reportId??null,i.now);
  sealStoreBatchRound(db,row.batch_id,round,i.now);
}

export function listStoreBatches(db:LocalDatabase,accountId:string,userId:string){
  // Keep paused/pending batches discoverable and each completed round individually downloadable.
  const batches=db.rows<{id:string;created_at:string;cycles:number;truncated:number;members:number}>(`SELECT b.*, (SELECT COUNT(*) FROM competitor_store_batch_members m WHERE m.batch_id=b.id) AS members
    FROM competitor_store_batches b WHERE b.account_id=? AND b.requested_by=? ORDER BY b.created_at DESC,b.id DESC LIMIT 50`,accountId,userId);
  return batches.map(b=>({...b,reports:db.rows<{id:string;round:number;finished_at:string;status:string;snapshots:number}>(`SELECT id,round,finished_at,status,snapshots
    FROM competitor_store_batch_reports WHERE batch_id=? ORDER BY round DESC`,b.id)}));
}

export function readStoreBatchReport(db:LocalDatabase,id:string,accountId:string,userId:string){
  return db.row<{id:string;round:number;finished_at:string;status:string;csv:string}>(`SELECT r.id,r.round,r.finished_at,r.status,r.csv
    FROM competitor_store_batch_reports r JOIN competitor_store_batches b ON b.id=r.batch_id
    JOIN accounts a ON a.id=b.account_id AND a.is_active=1 WHERE r.id=? AND b.account_id=? AND b.requested_by=?`,id,accountId,userId);
}

/** Read the frozen report through the same authorization/barrier as download.
 *  Do not parse all metrics through the importer: a round can exceed 10,000 metric cells.
 */
export function summarizeStoreBatch(csv:string){
  const summary=withoutUnverifiedAuditRows(csv,new Set(['lacuna_acao','cobertura_anuncio']));
  if(summary===null)throw Error('formato da planilha do lote não reconhecido');
  const text=(value:unknown)=>typeof value==='string'?value:'';
  const rows=parseCsvText(summary);
  const items=rows.flatMap(r=>{
    if(r.tipo_registro==='cobertura_anuncio'&&r.situacao!=='saved')return [{
      priority:'confirmar',title:text(r.titulo),label:text(r.fundamento),next:'Confira o estado da tarefa antes de repetir a coleta.',url:'',at:text(r.observado_em)
    }];
    if(r.tipo_registro!=='lacuna_acao')return [];
    return [{priority:text(r.situacao),title:text(r.titulo),label:text(r.valor),next:text(r.observacao),url:text(r.fonte_url),at:text(r.fonte_observada_em)}];
  });
  items.sort((a,b)=>Number(b.priority==='agir')-Number(a.priority==='agir'));
  const actionable=items.filter(x=>x.priority==='agir').length;
  return {items:items.slice(0,50),total:items.length,actionable,needsConfirmation:items.length-actionable};
}
