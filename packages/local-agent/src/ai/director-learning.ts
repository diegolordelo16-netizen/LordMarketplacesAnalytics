import type {LocalDatabase} from '../db/database';
import {z} from 'zod';
export const directorObservationSchema=z.object({accountId:z.string().min(1).max(200),planId:z.string().uuid(),recommendationId:z.string().uuid(),beforeSnapshotId:z.string().min(1).max(200),afterSnapshotId:z.string().min(1).max(200),appliedAt:z.string().datetime(),metric:z.enum(['orders','gmv','netRevenue','cvr']),confirmed:z.literal(true)}).strict();
type Snapshot={id:string;account_id:string;listing_id:string;captured_at:string;source_class:string;evidence_json:string;metrics_json:string};
export type ObservedWindow={from:string;to:string;days:number;filters:string};
export const observedWindow=(evidence:Record<string,unknown>,now=Date.now()):ObservedWindow|null=>{
      if(typeof evidence.filtersAndPeriod!=='string'||evidence.coverageWarnings)return null;
      const entries=evidence.filtersAndPeriod.split('|').map(x=>x.split('='));
      if(entries.some(x=>x.length!==2)||new Set(entries.map(x=>x[0])).size!==entries.length)return null;
      const starts=entries.filter(([k])=>/^(start_date|date_from|data inicial|start date)$/.test(k??''));
      const ends=entries.filter(([k])=>/^(end_date|date_to|data final|end date)$/.test(k??''));
      const from=starts[0]?.[1],to=ends[0]?.[1];
      const valid=(v:string|undefined)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
      if(starts.length!==1||ends.length!==1||!valid(from)||!valid(to)||!from||!to||from>to||to+'T23:59:59.999Z'>=new Date(now).toISOString())return null;
      const days=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;
      if(days<1||days>366)return null;
      const filters=JSON.stringify(entries.filter(([k])=>!/^(start_date|date_from|data inicial|start date|end_date|date_to|data final|end date)$/.test(k??'')).sort((a,b)=>(a[0]??'').localeCompare(b[0]??'')));
      return {from,to,days,filters};
    };
const evidenceSchema=z.object({receiptCaptureKey:z.string().regex(/^[a-f0-9]{64}$/)}).passthrough();
const metricsSchema=z.record(z.string(),z.unknown());
const value=(m:Record<string,unknown>,k:string)=>typeof m[k]==='number'&&Number.isFinite(m[k])&&Number(m[k])>=0?Number(m[k]):null;
export function compareDirectorObservations(db:LocalDatabase,i:z.infer<typeof directorObservationSchema>,listingId:string,recommendationCreatedAt:string,window:(evidence:Record<string,unknown>)=>ObservedWindow|null,minSampleSize:number,now=Date.now()){
 const read=(id:string)=>{
  const row=db.row<Snapshot>('SELECT id,account_id,listing_id,captured_at,source_class,evidence_json,metrics_json FROM listing_snapshots WHERE id=? AND account_id=? AND listing_id=?',id,i.accountId,listingId);
  if(!row||row.source_class!=='A_PRIMARY_UI')throw Error('snapshot primário da loja e anúncio necessário');
  const evidence=evidenceSchema.parse(JSON.parse(row.evidence_json)),period=window(evidence);
  if(!period||!db.row("SELECT capture_key FROM capture_receipts WHERE account_id=? AND method='capture.ingest' AND capture_key=?",i.accountId,evidence.receiptCaptureKey))throw Error('recibo e janela explícita necessários');
  const captured=Date.parse(row.captured_at),periodEnd=Date.parse(period.to+'T23:59:59.999Z');
  if(!Number.isFinite(captured)||captured<periodEnd||captured>now)throw Error('snapshot temporalmente inválido');
  return {row,period,metrics:metricsSchema.parse(JSON.parse(row.metrics_json)),captured};
 };
 const before=read(i.beforeSnapshotId),after=read(i.afterSnapshotId),applied=Date.parse(i.appliedAt);
 if(!Number.isFinite(applied)||applied<Date.parse(recommendationCreatedAt)||applied>now||before.captured>=applied||Date.parse(after.period.from+'T00:00:00Z')<=applied||before.period.days!==after.period.days||before.period.filters!==after.period.filters||before.period.to>=after.period.from)throw Error('janelas equivalentes, não sobrepostas e ação entre períodos necessárias');
 const measurement=(m:Record<string,unknown>)=>{
  const orders=value(m,'orders'),visits=value(m,'visits');
  if(i.metric==='cvr')return orders!==null&&visits!==null&&visits>0&&orders<=visits?orders/visits*100:null;
  return value(m,i.metric);
 };
 const baseline=measurement(before.metrics),observed=measurement(after.metrics),sample=Math.min(value(before.metrics,i.metric==='cvr'?'visits':'orders')??0,value(after.metrics,i.metric==='cvr'?'visits':'orders')??0);
 if(baseline===null||observed===null||!Number.isSafeInteger(sample)||sample<minSampleSize||sample>10000000)throw Error('métrica ou amostra insuficiente');
 return {baseline,observed,sample,measuredAt:after.row.captured_at,improved:observed>baseline,causalProof:false as const,source:'A_PRIMARY_UI' as const,windows:[before.period,after.period]};
}
