import {describe,it,expect} from 'vitest';
import {reliability,defaultScoring,scoringSchema,benchmarkQuality,verifiedCorrection,detailSchema,comparisonAgreement,evidenceQuality} from '../src/ai/reliability';
describe('4.0.5 reliability',()=>{
 const sample={samples:5,successes:5,valid:5,invalid:0,latency:100,cost:0};
 const snapshots=[{id:'s',pageKind:'sales',referenceAt:'2026-12-01',sourceClass:'OBSERVED',metrics:{orders:0}}];
 it('requires evaluated samples and keeps scores bounded',()=>{
  expect(reliability({...sample,valid:0},3,defaultScoring)).toBeNull();
  const score=reliability(sample,3,defaultScoring)!;
  expect(score).toBeGreaterThan(90);expect(score).toBeLessThanOrEqual(100);
  expect(reliability({...sample,valid:0,invalid:5},3,defaultScoring)).toBeLessThan(score);
  expect(reliability({...sample,cost:0.01,latency:9000},3,defaultScoring)).toBeLessThan(score);
  expect(scoringSchema.safeParse({...defaultScoring,cost:21}).success).toBe(false);
 });
 it('validates synthetic outputs exactly and never credits no claims',()=>{
  expect(benchmarkQuality('arithmetic','42')).toBe('VALID');
  expect(benchmarkQuality('arithmetic','42 approximately')).toBe('INVALID');
  expect(evidenceQuality('{"claims":[],"hypotheses":[],"missing":[]}',snapshots)).toBe('NOT_EVALUATED');
 });
 it('requires local evidence for numeric corrections including zero',()=>{
  expect(verifiedCorrection({note:'',snapshotId:'s',metric:'orders',expectedValue:0},snapshots)).toBe(true);
  expect(verifiedCorrection({note:'',snapshotId:'s',metric:'orders',expectedValue:1},snapshots)).toBe(false);
  expect(detailSchema.safeParse({snapshotId:'s',note:''}).success).toBe(false);
 });
 it('does not mistake consensus for evidence or missing claims for agreement',()=>{
  const c={snapshotId:'s',metric:'orders',value:0};
  expect(comparisonAgreement([{claims:[c]},{claims:[{...c,value:1}]}])[0]?.status).toBe('DIVERGE');
  expect(comparisonAgreement([{claims:[c]},{claims:[]}])).toEqual([]);
 });
});
