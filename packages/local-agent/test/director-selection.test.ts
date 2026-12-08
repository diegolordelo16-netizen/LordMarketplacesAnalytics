import { describe, expect, it } from 'vitest';
import { runAgents, synthesize, type AgentContext, type AgentRecommendation } from '../src/ai/agents';
import { directorPriority } from '../src/ai/director-priority';
import { learningActionKey } from '../src/control/observed-learning';

const ctx: AgentContext = {
  accountId: 'a', listingId: 'listing', marketplace: 'mercado_livre',
  window: { start: '2026-11-01T00:00:00.000Z', end: '2026-11-28T23:59:59.999Z', days: 28 },
  metrics: { contributionMarginPct: 12, adSpendCents: 2000, adRevenueCents: 0 },
  dataConfidence: 0.95, missingData: [],
};
const [base] = runAgents(['ads'], ctx);
const first: AgentRecommendation = { ...base!, confidence: 0.95 };
const alternative: AgentRecommendation = { ...base!, agentKey: 'voice_of_customer', actionProposed: 'Revisar ocorrências de devolução', confidence: 0.86 };
const traffic: AgentRecommendation = { ...base!, agentKey: 'seo_demand', actionProposed: 'Revisar SEO', confidence: 0.85 };
const key = (r: AgentRecommendation) => learningActionKey(r.agentKey, r.actionProposed);

describe('Director: alternativa baseada em evidências após histórico desfavorável', () => {
  it('retém o sinal cauteloso na análise, mas prioriza a próxima candidata elegível', () => {
    const recs = [alternative, first];
    expect(synthesize(recs, ctx).finalAction).toBe(first);
    const plan = synthesize(recs, ctx, { deferAction: rec => key(rec) === key(first) });
    expect(plan.finalAction).toBe(alternative);
    expect(plan.recommendations).toEqual(recs);
    expect(plan.notes.join(' ')).toMatch(/histórico observacional desfavorável/i);
  });

  it('expõe a alternativa para revisão só após a conciliação, sem promover recibo antigo', () => {
    const summary = synthesize([first, alternative], ctx, { deferAction: rec => rec === first });
    const capturedAt = ctx.window.end;
    const record = {
      id: 'r', account_id: ctx.accountId, listing_id: ctx.listingId,
      period_start: ctx.window.start, period_end: ctx.window.end, source_class: 'B_PLATFORM_EXPORT',
      evidence_json: '{"costFieldsConfirmed":true}', net_revenue_cents: 9000, product_cost_cents: 5000,
      packaging_cents: 0, shipping_cents: 0, marketplace_fees_cents: 0, taxes_cents: 0,
      ad_spend_cents: 0, refunds_cents: 0, return_logistics_cents: 0, cancellation_loss_cents: 0, other_costs_cents: 0,
    };
    const observed = { context: ctx, summary, snapshotId: 's', capturedAt, windowVerified: true, records: [record], observedRevenue: { gmv: 100, netRevenue: 90 } };
    const now = Date.parse('2026-12-02T12:00:00Z');
    expect(directorPriority(observed, now)).toMatchObject({
      tier: 'REVIEW_RECOMMENDATIONS', recommendationForReview: alternative.actionProposed,
      finalActionEligible: true, requiresHumanReview: true, mode: 'RECOMMENDATION_ONLY',
    });
    expect(directorPriority({ ...observed, records: [] }, now)).toMatchObject({
      tier: 'RECONCILE_FINANCE', recommendationForReview: null,
    });
    expect(directorPriority({ ...observed, capturedAt: '2026-09-01T00:00:00Z' }, now)).toMatchObject({
      tier: 'COLLECT_EVIDENCE', recommendationForReview: null,
    });
  });

  it('não faz fallback para evidência fraca, tráfego com margem desconhecida ou outra cautela', () => {
    const recs = [first, { ...alternative, confidence: 0.69 }, traffic];
    const options = { deferAction: (rec: AgentRecommendation) => key(rec) === key(first) };
    expect(synthesize(recs, { ...ctx, metrics: {} }, options).finalAction).toBeNull();
    expect(synthesize([first, alternative], ctx, { deferAction: () => true }).finalAction).toBeNull();
    expect(synthesize([first, alternative], { ...ctx, dataConfidence: 0.69 }, options).finalAction).toBeNull();
    expect(synthesize([first, alternative], { ...ctx, dataConfidence: Number.NaN }, options).finalAction).toBeNull();
    expect(synthesize([first, {...alternative, confidence: Infinity}], ctx, options).finalAction).toBeNull();
  });

  it('mantém a proteção de margem negativa e nunca promove a sugestão vedada', () => {
    const plan = synthesize([first, traffic], { ...ctx, metrics: { contributionMarginPct: -3 } }, { deferAction: () => true });
    expect(plan.finalAction).toBeNull();
    expect(plan.recommendations).toEqual([first]);
    expect(plan.conflicts).toHaveLength(1);
  });
});
