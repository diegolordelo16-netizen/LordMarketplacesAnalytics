import { describe, expect, it } from 'vitest';
import { approvedMissionRequests, previewMission, reviewMissionReceipts, adaptiveListingOrder } from '../src/ai/autonomous-missions';
const now = Date.parse('2026-12-09T20:00:00Z');
const mission = {
  missionId:'12345678-1234-4234-8234-123456789012',ownerId:'owner',accountId:'store',
  title:'Monitorar oportunidades', listingIds:Array.from({length:21},(_,i)=>'listing-'+i),
  days:30,cadenceMinutes:60,startsAt:'2026-12-09T10:00:00Z',enabled:true,
  expectedRevision:'87654321-4321-4321-8321-210987654321',
};
const policy={enabled:true,automatic:true,collectEvidence:false,objectives:[{goal:'PROFIT',weight:100}],maxSpecialists:4};
describe('autonomous mission preview',()=>{
  it('defaults to disabled and requires automatic Director permission',()=>{
    const {enabled,...rest}=mission;
    expect(previewMission(rest,policy,now).batches).toEqual([]);
    expect(previewMission(mission,{...policy,automatic:false},now).status).toBe('POLICY_BLOCKED');
  });
  it('uses existing Director constraints and deterministic retry ids',()=>{
    const p=previewMission(mission,policy,now);
    expect(p.status).toBe('READY');
    expect(p.batches.map(b=>b.listingIds.length)).toEqual([10,10,1]);
    expect(p.specialists[0]).toBe('finance');
    expect(previewMission(mission,policy,now+1000).batches).toEqual(p.batches);
    expect(new Set(p.batches.map(b=>b.requestId)).size).toBe(3);
    const requests=approvedMissionRequests(p,{fingerprint:p.fingerprint,slot:p.slot!,confirmed:true});
    expect(requests.every(r=>r.automatic && r.confirmed)).toBe(true);
  });
  it('separates accounts, owners, revisions and time slots',()=>{
    const p=previewMission(mission,policy,now);
    for(const changed of [{...mission,accountId:'other'},{...mission,ownerId:'other'},
      {...mission,expectedRevision:mission.missionId}]){
      expect(previewMission(changed,policy,now).batches[0]?.requestId).not.toBe(p.batches[0]?.requestId);
    }
    expect(previewMission(mission,policy,now+3600000).batches[0]?.requestId).not.toBe(p.batches[0]?.requestId);
  });
  it('does not backfill missed slots or repeat a completed slot',()=>{
    const p=previewMission(mission,policy,now);
    expect(p.nextAt).toBe('2026-12-09T21:00:00.000Z');
    expect(p.batches).toHaveLength(3);
    expect(previewMission(mission,policy,now,p.slot!).status).toBe('ALREADY_COMPLETED');
    expect(previewMission(mission,policy,Date.parse(mission.startsAt)-1).status).toBe('NOT_DUE');
    expect(()=>previewMission(mission,policy,now,'2026-12-09T19:01:00Z')).toThrow();
  });
  it('rejects duplicate listings, extra action instructions and excessive frequency',()=>{
    expect(()=>previewMission({...mission,listingIds:['x','x']},policy,now)).toThrow();
    expect(()=>previewMission({...mission,publish:true},policy,now)).toThrow();
    expect(()=>previewMission({...mission,cadenceMinutes:1},policy,now)).toThrow();
  });
  it('invalidates changed mission or policy and mismatched approvals',()=>{
    const p=previewMission(mission,policy,now);
    const approval={fingerprint:p.fingerprint,slot:p.slot!,confirmed:true as const};
    expect(()=>approvedMissionRequests(previewMission({...mission,title:'Outra'},policy,now),approval)).toThrow();
    expect(()=>approvedMissionRequests(previewMission(mission,{...policy,collectEvidence:true},now),approval)).toThrow();
    expect(()=>approvedMissionRequests(previewMission(mission,{...policy,automatic:false},now),approval)).toThrow();
  });
  it('adapts execution order to confirmed financial and stock risks without changing scope',()=>{
    const observation={snapshotId:'snapshot',observedAt:new Date(now-1000).toISOString(),observedProfitCents:null,observedStockDays:null};
    const result=adaptiveListingOrder(['normal','stock','margin','other'],[
      {...observation,listingId:'stock',tier:'PROTECT_STOCK',observedStockDays:2},
      {...observation,listingId:'margin',tier:'PROTECT_MARGIN',observedProfitCents:-1200},
      {...observation,listingId:'not-authorized',tier:'PROTECT_MARGIN',observedProfitCents:-5000},
    ],now);
    expect(result.listingIds).toEqual(['margin','stock','normal','other']);
    expect(result.priorities.map(p=>p.listingId)).toEqual(['margin','stock']);
    const preview=previewMission({...mission,listingIds:result.listingIds},policy,now);
    expect(preview.batches.flatMap(b=>b.listingIds)).toEqual(result.listingIds);
    expect(previewMission({...mission,listingIds:result.listingIds},policy,now,preview.slot!).status).toBe('ALREADY_COMPLETED');
  });
  it('does not prioritize stale, conflicting, future, missing or unverified observations',()=>{
    const good={listingId:'b',tier:'PROTECT_MARGIN',snapshotId:'snapshot',observedAt:new Date(now-1000).toISOString(),observedProfitCents:-10,observedStockDays:null};
    for(const observations of [[good,good],[{...good,snapshotId:null}],[{...good,observedAt:new Date(now-8*86400000).toISOString()}],[{...good,observedAt:new Date(now+1).toISOString()}],[{...good,observedProfitCents:0}],[{...good,tier:'COLLECT_EVIDENCE'}]]){
      expect(adaptiveListingOrder(['a','b'],observations,now)).toEqual({listingIds:['a','b'],priorities:[]});
    }
  });
  it('never marks partial, unrelated, duplicate or unproven receipts as verified',()=>{
    const verified={requestId:'a',status:'VERIFIED' as const,evidenceId:'receipt'};
    expect(reviewMissionReceipts(['a'],[verified])).toBe('VERIFIED');
    expect(reviewMissionReceipts(['a','b'],[verified])).toBe('INCONCLUSIVE');
    expect(reviewMissionReceipts(['b'],[verified])).toBe('INCONCLUSIVE');
    expect(reviewMissionReceipts(['a'],[verified,verified])).toBe('INCONCLUSIVE');
    expect(reviewMissionReceipts(['a'],[{requestId:'a',status:'VERIFIED'}])).toBe('INCONCLUSIVE');
    expect(reviewMissionReceipts(['a'],[{requestId:'a',status:'FAILED'}])).toBe('FAILED');
  });
});
