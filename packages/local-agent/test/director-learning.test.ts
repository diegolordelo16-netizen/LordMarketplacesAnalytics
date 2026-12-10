import {describe,it,expect,beforeEach,afterEach} from 'vitest';
import {LocalDatabase} from '../src/db/database';
import {compareDirectorObservations} from '../src/ai/director-learning';
import {observedLearning,learningActionKey,learningPolicySchema} from '../src/control/observed-learning';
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
 it('does not inflate verified learning with recaptured overlapping windows and excludes changed evidence',()=>{
  // Isolated synthetic SQLite records; two distinct snapshot pairs cover the same periods.
  db.db.exec(`CREATE TABLE agent_recommendations(id TEXT PRIMARY KEY,agent_run_id TEXT,account_id TEXT,listing_id TEXT,action_proposed TEXT,created_at TEXT);
  CREATE TABLE agent_runs(id TEXT PRIMARY KEY,agent_key TEXT,account_id TEXT);
  CREATE TABLE human_feedback(id TEXT PRIMARY KEY,recommendation_id TEXT,decision TEXT,outcome_json TEXT,created_at TEXT);
  CREATE TABLE director_verified_outcomes(id TEXT,feedback_id TEXT,recommendation_id TEXT,user_id TEXT,account_id TEXT,listing_id TEXT,plan_id TEXT,before_snapshot_id TEXT,after_snapshot_id TEXT,metric TEXT,applied_at TEXT,baseline_value REAL,after_value REAL,sample_size INTEGER,action_key TEXT);`);
  db.db.prepare('UPDATE listing_snapshots SET evidence_json=? WHERE id=?').run(JSON.stringify({receiptCaptureKey:'a'.repeat(64),filtersAndPeriod:'start_date=2026-11-01|end_date=2026-11-07'}),'before');
  db.db.prepare('UPDATE listing_snapshots SET evidence_json=? WHERE id=?').run(JSON.stringify({receiptCaptureKey:'b'.repeat(64),filtersAndPeriod:'start_date=2026-11-10|end_date=2026-11-16'}),'after');
  for(const id of ['before','after'])db.db.prepare('INSERT INTO listing_snapshots SELECT ?,account_id,listing_id,captured_at,source_class,evidence_json,metrics_json FROM listing_snapshots WHERE id=?').run(id+'-copy',id);
  const action='revisar título',key=learningActionKey('finance',action);
  db.db.prepare('INSERT INTO agent_runs VALUES(?,?,?)').run('run','finance','a');
  const outcome={success:true,measuredAt:'2026-11-17T00:00:00Z',baseline:{orders:10},after:{orders:12},sampleSize:10,source:'A_PRIMARY_UI'};
  for(let n=0;n<2;n++){
   const rec='123e4567-e89b-42d3-a456-42661417400'+(n+1),feedback='feedback'+n,suffix=n?'-copy':'';
   db.db.prepare('INSERT INTO agent_recommendations VALUES(?,?,?,?,?,?)').run(rec,'run','a','listing',action,'2026-11-08T00:00:00Z');
   db.db.prepare('INSERT INTO human_feedback VALUES(?,?,?,?,?)').run(feedback,rec,'IMPLEMENTADO',JSON.stringify(outcome),'2026-11-18T00:00:0'+n+'Z');
   db.db.prepare('INSERT INTO director_verified_outcomes VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('v'+n,feedback,rec,'owner','a','listing',i.planId,'before'+suffix,'after'+suffix,'orders',i.appliedAt,10,12,10,key);
  }
  const policy=learningPolicySchema.parse({enabled:true,days:90,minObservations:3,minSampleSize:10,warnBelowPct:40,positiveAtPct:75,sources:['A_PRIMARY_UI']});
  const report=()=>observedLearning(db,'a',policy,new Date(now),true,'owner');
  expect(report()).toMatchObject({groups:[{observations:1,successes:1,status:'INSUFFICIENT'}],excluded:1,overlapExcluded:1,receiptExcluded:0});
  db.db.prepare('UPDATE listing_snapshots SET metrics_json=? WHERE id=?').run(JSON.stringify({orders:99,visits:100}),'after-copy');
  expect(report()).toMatchObject({groups:[{observations:1,status:'INSUFFICIENT'}],receiptExcluded:1,overlapExcluded:0});
  expect(observedLearning(db,'a',policy,new Date(now),true,'other').groups).toEqual([]);
 });

 it('calculates from persisted snapshots with real sample count, not caller values',()=>{expect(compare()).toMatchObject({baseline:10,observed:12,sample:10,improved:true,causalProof:false});});
 it('rejects wrong account, insufficient sample, missing receipt or overlapping action',()=>{
  expect(()=>compare({...i,accountId:'other'})).toThrow();
  expect(()=>compare(i,11)).toThrow();
  expect(()=>compare({...i,appliedAt:'2026-11-12T00:00:00Z'})).toThrow();
  db.db.prepare('DELETE FROM capture_receipts WHERE capture_key=?').run('b'.repeat(64));
  expect(()=>compare()).toThrow();
 });
});
