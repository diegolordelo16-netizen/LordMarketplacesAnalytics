import {describe,it,expect} from 'vitest';
import {validateEvidence,evidencePrompt,compactSnapshots} from '../src/ai/evidence-review';
const snapshots=[{id:'s1',pageKind:'sales',referenceAt:'2026-12-01',sourceClass:'OBSERVED',metrics:{revenue:0,orders:12}}];
describe('local evidence review',()=>{
 it('preserves zero and distinguishes exact, contradicted and absent',()=>{
  const result=validateEvidence(JSON.stringify({claims:[{snapshotId:'s1',metric:'revenue',value:0},{snapshotId:'s1',metric:'orders',value:13},{snapshotId:'missing',metric:'orders',value:1}],hypotheses:[],missing:[]}),snapshots);
  expect(result.status).toBe('CONTRADICTED');
  expect(result.claims.map(c=>c.status)).toEqual(['SUPPORTED','CONTRADICTED','UNSUPPORTED']);
 });
 it('rejects free text and extra fields',()=>{
  expect(validateEvidence('verified!',snapshots).status).toBe('INVALID_FORMAT');
  expect(validateEvidence('{"claims":[],"hypotheses":[],"missing":[],"trusted":true}',snapshots).status).toBe('INVALID_FORMAT');
 });
 it('does not verify speculation and does not lose zero',()=>{
  expect(validateEvidence('{"claims":[],"hypotheses":["growth"],"missing":[]}',snapshots).status).toBe('NO_CLAIMS');
  expect(compactSnapshots([...snapshots,{...snapshots[0]!,id:'empty',metrics:{}}])).toEqual(snapshots);
 });
 it('learns only fixed approved feedback categories',()=>{
  expect(evidencePrompt(['WRONG_METRIC'])).toContain('valor numérico literal');
  expect(evidencePrompt([])).not.toContain('valor numérico literal');
 });
});
