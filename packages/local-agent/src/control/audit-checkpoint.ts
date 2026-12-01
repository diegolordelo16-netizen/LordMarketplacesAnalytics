import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import type {SecretStore} from '../security/secrets';

export const auditCheckpointSchema=z.object({
  version:z.literal(1),throughId:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  count:z.number().int().nonnegative().max(200000),
  digest:z.string().regex(/^[a-f0-9]{64}$/),
  createdAt:z.string().datetime(),createdBy:z.string().min(1).max(200),
  signature:z.string().regex(/^[a-f0-9]{64}$/)
}).strict();
export type AuditCheckpoint=z.infer<typeof auditCheckpointSchema>;
function message(c:Omit<AuditCheckpoint,'signature'>){
  return JSON.stringify([c.version,c.throughId,c.count,c.digest,c.createdAt,c.createdBy]);
}
/** Hash an immutable prefix in bounded batches; fixed columns avoid schema-dependent ordering. */
export function auditDigest(db:LocalDatabase,throughId:number){
  const hash=createHash('sha256');let cursor=0,count=0;
  while(cursor<throughId){
    const rows=db.rows<Record<string,unknown>>('SELECT id,at,actor_user_id,actor_role,action,entity,entity_id,account_id,result,reason,before_json,after_json,correlation_id FROM audit_log WHERE id>? AND id<=? ORDER BY id LIMIT 500',cursor,throughId);
    if(!rows.length)break;
    for(const row of rows){
      hash.update(JSON.stringify(Object.keys(row).sort().map(k=>[k,row[k]]))+'\n');
      count++;if(count>200000)throw Error('prefixo acima do limite de 200 mil eventos; exporte e arquive antes de gerar novo selo');
      cursor=Number(row.id);
    }
  }
  return {count,digest:hash.digest('hex')};
}
export function createAuditCheckpoint(db:LocalDatabase,secrets:SecretStore,actor:string):AuditCheckpoint{
  return db.transaction(()=>{
    const throughId=db.row<{n:number}>('SELECT COALESCE(MAX(id),0) n FROM audit_log')?.n??0;
    const data={version:1 as const,throughId,...auditDigest(db,throughId),createdAt:new Date().toISOString(),createdBy:actor};
    return {...data,signature:secrets.signAuditCheckpoint(message(data))};
  });
}
export function verifyAuditCheckpoint(db:LocalDatabase,secrets:SecretStore,input:unknown){
  const c=auditCheckpointSchema.parse(input);
  const {signature,...data}=c;
  if(!secrets.verifyAuditCheckpoint(message(data),signature))return {valid:false,reason:'INVALID_SIGNATURE',throughId:c.throughId};
  return db.transaction(()=>{
    const actual=auditDigest(db,c.throughId);
    const valid=actual.count===c.count&&actual.digest===c.digest;
    return {valid,reason:valid?'MATCH':'PREFIX_CHANGED',throughId:c.throughId,count:actual.count};
  });
}
