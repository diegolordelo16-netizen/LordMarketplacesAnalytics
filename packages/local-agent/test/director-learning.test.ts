import {describe,it,expect,beforeEach,afterEach} from 'vitest';
import {LocalDatabase} from '../src/db/database';
import {compareDirectorObservations} from '../src/ai/director-learning';
let db:LocalDatabase;
const i={accountId:'a',planId:'123e4567-e89b-42d3-a456-426614174000',recommendationId:'123e4567-e89b-42d3-a456-426614174001',beforeSnapshotId:'before',afterSnapshotId:'after',appliedAt:'2026-11-09T12:00:00Z',metric:'orders' as const,confirmed:true as const};
const windows={before:{from:'2026-11-01',to:'2026-11-07',days:7,filters:'[]'},after:{from:'2026-11-10',to:'2026-11-16',days:7,filters:'[]'}};
const now=Date.parse('2026-11-20T00:00:00Z');
beforeEach(()=>{
 db=new LocalDatabase({file:':memory:',memory:true});
 db.db.exec('CREATE TABLE listing_snapshots(id TEXT PRIMARY KEY,account_id TEXT,listing_id TEXT,captured_at TEXT,source_class TEXT,evidence_json TEXT,metrics_json TEXT);CREATE TABLE capture_receipts(account_id TEXT,method TEXT,capture_key TEXT);');
 const insert=db.db.prepare('INSERT INTO listing_snapshots VALUES(?,?,?,?,?,?,?)');
 insert.run('before','a','listing','2026-11-08T00:00:00Z','A_PRIMARY_UI',JSON.stringify({receiptCaptureKey:'a'.repeat(64),window:'before'}),JSON.stringify({orders:10,visits:100}));
 insert.run('after','a','listing','2026-11-17T00:00:00Z','A_PRIMARY_UI',JSON.stringify({receiptCaptureKey:'b'.repeat(64),window:'after'}),JSON.stringify({orders:12,visits:100}));
 db.db.prepare('INSERT INTO capture_receipts VALUES(?,?,?)').run('a','capture.ingest','a'.repeat(64));
 db.db.prepare('INSERT INTO capture_receipts VALUES(?,?,?)').run('a','capture.ingest','b'.repeat(64));
});
afterEach(()=>db.close());
const window=(e:Record<string,unknown>)=>e.window==='before'?windows.before:e.window==='after'?windows.after:null;
const compare=(input=i,min=10)=>compareDirectorObservations(db,input,'listing','2026-11-08T00:00:00Z',window,min,now);
describe('Verified Director observational learning',()=>{
 it('calculates from persisted snapshots with real sample count, not caller values',()=>{expect(compare()).toMatchObject({baseline:10,observed:12,sample:10,improved:true,causalProof:false});});
 it('rejects wrong account, insufficient sample, missing receipt or overlapping action',()=>{
  expect(()=>compare({...i,accountId:'other'})).toThrow();
  expect(()=>compare(i,11)).toThrow();
  expect(()=>compare({...i,appliedAt:'2026-11-12T00:00:00Z'})).toThrow();
  db.db.prepare('DELETE FROM capture_receipts WHERE capture_key=?').run('b'.repeat(64));
  expect(()=>compare()).toThrow();
 });
});
