import { createHash } from 'node:crypto';
import { z } from 'zod';
import { directorCreateSchema } from './director-plans';
import { directorPolicySchema, selectDirectorSpecialists } from './director-objectives';

const id = z.string().min(1).max(200);
const uuid = z.string().uuid();
export const missionSchema = z.object({
  missionId: uuid,
  ownerId: id,
  accountId: id,
  title: z.string().trim().min(1).max(160),
  listingIds: z.array(id).min(1).max(100).refine(v => new Set(v).size === v.length, 'anúncios duplicados'),
  days: z.number().int().min(1).max(365),
  cadenceMinutes: z.number().int().min(60).max(43200),
  startsAt: z.string().datetime(),
  enabled: z.boolean().default(false),
  browserRead: z.boolean().optional(),
  expectedRevision: uuid,
}).strict();
export type Mission = z.infer<typeof missionSchema>;
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function requestId(value: unknown): string {
  const s = sha(value);
  // UUID layout for the existing Director request-id validator; deterministic, not a secret.
  return s.slice(0,8)+'-'+s.slice(8,12)+'-4'+s.slice(13,16)+'-8'+s.slice(17,20)+'-'+s.slice(20,32);
}
const iso = (ms: number) => new Date(ms).toISOString();
export type MissionBatch = Omit<z.infer<typeof directorCreateSchema>, 'confirmed' | 'automatic'>;

/**
 * Pure orchestration preview, not a permission boundary.
 * Use the current authenticated user's account and Director policy, never data from a page/LLM.
 * No database, browser, external AI, or side effects. Existing Director is the sole executor.
 */
export function previewMission(raw: unknown, rawPolicy: unknown, now: number, lastCompletedSlot?: string) {
  const mission = missionSchema.parse(raw);
  const policy = directorPolicySchema.parse(rawPolicy);
  if (!Number.isSafeInteger(now) || now < 0 || now > 8.64e15) throw Error('relógio inválido');
  const start = Date.parse(mission.startsAt);
  const interval = mission.cadenceMinutes * 60000;
  const slotIndex = now < start ? -1 : Math.floor((now-start)/interval);
  const slot = slotIndex < 0 ? null : iso(start + slotIndex*interval);
  const nextAt = iso(start + (slotIndex+1)*interval);
  if (lastCompletedSlot !== undefined) {
    const previous = Date.parse(z.string().datetime().parse(lastCompletedSlot));
    if (previous < start || previous > now || (previous-start)%interval !== 0) throw Error('recibo de janela inválido');
  }
  const status = !mission.enabled ? 'DISABLED' : !policy.enabled || !policy.automatic ? 'POLICY_BLOCKED' : !slot ? 'NOT_DUE' :
    lastCompletedSlot !== undefined && Date.parse(lastCompletedSlot) >= Date.parse(slot) ? 'ALREADY_COMPLETED' : 'READY';
  const fingerprint = sha([mission.missionId,mission.ownerId,mission.accountId,mission.title,mission.listingIds,mission.days,mission.cadenceMinutes,mission.startsAt,mission.enabled,mission.expectedRevision,policy.enabled,policy.automatic,policy.collectEvidence,policy.officialApiEvidence??false,policy.maxSpecialists,policy.objectives,...(mission.browserRead?[true]:[])]);
  const batches: MissionBatch[] = [];
  if (status === 'READY') {
    for (let i=0; i<mission.listingIds.length; i+=10) {
      batches.push({
        accountId: mission.accountId, expectedRevision: mission.expectedRevision,
        requestId: requestId(['lord-mission-v1',mission.ownerId,mission.accountId,mission.missionId,fingerprint,slot,i]),
        listingIds: mission.listingIds.slice(i,i+10), days: mission.days,
      });
    }
  }
  return {status, slot, nextAt, fingerprint, batches, specialists: selectDirectorSpecialists(policy),
    mode: 'RECOMMENDATION_ONLY' as const, skippedHistoricalSlots: true as const};
}
export type MissionPreview = ReturnType<typeof previewMission>;
/** Only reorders explicitly authorized listings, never adds or drops work.
 * Caller supplies scoped current observations; the strict checks below prevent
 * ambiguous or unverified findings from gaining precedence. */
export function adaptiveListingOrder(listingIds:readonly string[],observations:readonly {
 listingId:string;tier:string;snapshotId:string|null;observedAt:string|null;
 observedProfitCents:number|null;observedStockDays:number|null;
}[],now:number){
 const byListing=new Map<string,typeof observations[number][]>();
 for(const o of observations){const items=byListing.get(o.listingId)??[];items.push(o);byListing.set(o.listingId,items);}
 const ranked=listingIds.map((listingId,index)=>{
  const matches=byListing.get(listingId)??[],o=matches.length===1?matches[0]:undefined;
  const age=now-Date.parse(o?.observedAt??'');
  const current=!!o?.snapshotId&&Number.isFinite(age)&&age>=0&&age<=7*86400000;
  const margin=current&&o?.tier==='PROTECT_MARGIN'&&Number.isSafeInteger(o.observedProfitCents)&&o.observedProfitCents!<0;
  const stock=current&&o?.tier==='PROTECT_STOCK'&&typeof o.observedStockDays==='number'&&Number.isFinite(o.observedStockDays)&&o.observedStockDays>=0&&o.observedStockDays<7;
  return {listingId,index,rank:margin?0:stock?1:2,source:margin||stock?o!:null};
 }).sort((a,b)=>a.rank-b.rank||a.index-b.index);
 return {listingIds:ranked.map(r=>r.listingId),priorities:ranked.flatMap(r=>r.source?[{listingId:r.listingId,tier:r.source.tier,snapshotId:r.source.snapshotId,observedAt:r.source.observedAt}]:[])};
}

/** Converts an explicitly approved current preview to the existing Director schema.
 * Approval must come from trusted authenticated service code; this helper cannot grant permissions.
 * Dispatch/recheck and durable approval storage are intentionally not wired in this increment.
 */
export function approvedMissionRequests(preview: MissionPreview, approval: {
  fingerprint: string; slot: string; confirmed: true;
}) {
  if (preview.status !== 'READY' || preview.slot !== approval.slot ||
      preview.fingerprint !== approval.fingerprint || approval.confirmed !== true) {
    throw Error('aprovação da missão ausente ou desatualizada');
  }
  return preview.batches.map(batch => directorCreateSchema.parse({...batch,automatic:true,confirmed:true}));
}

/** Conservative review only: a missing or mismatched receipt never becomes learning evidence. */
export function reviewMissionReceipts(expected: readonly string[], receipts: readonly {
  requestId: string; status: 'VERIFIED' | 'INCONCLUSIVE' | 'FAILED'; evidenceId?: string;
}[]) {
  if (!expected.length || new Set(expected).size !== expected.length ||
      new Set(receipts.map(r=>r.requestId)).size !== receipts.length ||
      receipts.some(r=>!expected.includes(r.requestId))) return 'INCONCLUSIVE' as const;
  if (receipts.some(r=>r.status==='FAILED')) return 'FAILED' as const;
  if (expected.every(id=>receipts.some(r=>r.requestId===id && r.status==='VERIFIED' &&
      typeof r.evidenceId==='string' && r.evidenceId.trim().length>0))) return 'VERIFIED' as const;
  return 'INCONCLUSIVE' as const;
}
