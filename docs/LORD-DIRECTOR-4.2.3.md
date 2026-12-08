# Lord Director AI 4.2.3 — initial implementation (#79)

Base: 4.2.2 master merge 332c83a883fb714103b2e60be8ae9caf64090755. The approved release remains unchanged.
D01 inventory reviewed at this baseline:

| Existing engine | Reuse boundary |
| --- | --- |
| ai/agents.ts | 14 pure specialists, runAgents, synthesize; analysis.run builds the observed context, agent.run marks user input as simulation |
| ai/adaptive-operations.ts | provider economics, degradation, quotas, evidence consensus, noncausal observations |
| ai/evidence-review.ts | evidence validation and correction contract |
| ai/provider-pool.ts | existing credential rotation and catalog; no new credential store |
| ai/local-ocr.ts | local OCR and detector, no new remote engine |
| capture receipt and navigation | verified context/receipt, deduplication and recovery |
| control/operation-policy.ts | effectivePermission, emergency stop and actor restrictions |
| control/scoped-limits.ts | scope-specific limits and reservation before controlled action |
| control/observed-learning.ts | opt-in, verified observations and minimum sample |
| growth/commercial-goals.ts | existing goal progress for sales/visits; do not reinterpret as profit |
| growth/strategy-memory.ts | strategy study windows, reconciled profit and guardrails |
| growth/financial-opportunity.ts | financial opportunities, not guaranteed return |
| existing task scheduler and Premium panel | controlled execution and user review, no second navigation |

D02 start: director-objectives.ts provides seven goals, bounded weighted specialist selection and opt-in policy validation, reusing the original director. The pure preview does not grant authorization or perform actions, network calls or persistence. Tests cover defaults, bounds, complete specialist mapping, conflicts, confidence and evidence.

Remaining D02: store account/user policy with revision and audit through authenticated IPC; reject inaccessible accounts and revoked permissions. D03-D08 remain pending: persistent plans, leases, evidence reconciliation, routing, financial ranking, learning, Premium panel integration, all real acceptance tests. No production handler currently calls the new preview. Do not expose it to untrusted data as an authorization boundary. Do not bump the distributable version until integration and release checks are complete.

## Integration increment
D02: personal account policy stored in SQLite with revision compare-and-swap and audit. D03: up to ten explicitly scoped listings in a sequential, dependency-linked local analysis plan; request and step IDs provide idempotency. D04 local-only: synchronous observed analysis, reservations, result and audit commit atomically; pending work resumes through the same step ID after restart, no external side effects. D05/D07 reuse existing specialist/evidence/observational learning pipeline through analysis.run; multimodal routing and autonomous scheduler remain pending. D08 initial controls inside existing AI screen. D06 additional financial prioritization remains pending. CI required; no distributor version bump.

### Local scheduler increment
Explicit opt-in at policy and plan levels. Two eligible plans per cycle, at most one step per plan per cycle, 60-second spacing, current owner/role/scope/emergency/revision/operational limit checks. Local SQLite transaction is the exclusive claim and receipt boundary; no asynchronous network side effects are permitted inside it. Rejected work pauses with an audited reason and requires a human retry or a replacement plan. Existing remote publication and provider reconciliation paths are not changed. Windows and Chromium validation required.

### Financial priority and evidence routing increment
Existing financialOpportunity validation factored into reconcileHistoricalContribution and reused without a hypothetical scenario. Ranking separates verified negative contribution, low observed stock, insufficient evidence, reconciliation, and recommendation review; never projects gain or invents effort. Per-plan ranking uses individual receipts and does not add alternative scenarios. Director receipts now record authorized collection handoff, scoped verified navigation memory count, current OCR/ONNX and Gemini policies, and observational learning caution. Actual external browser-job dispatch and verified commercial outcome ingestion remain pending; capability status does not prove a tool was invoked. Existing capture and remote publication guards are unchanged.

### Browser handoff increment
A separately opted-in automatic plan can queue one evidence collection per step on a previously confirmed personal LISTINGS route. The existing extension claims one durable request, starts its existing read-only browser agent using that job ID, and respects existing site permissions. Receipt identity includes job, account, URL, page kind and filters; only a newly captured listing snapshot with the matching receipt key and explicit compatible period can trigger a second local analysis. Uncertain or nonmatching evidence is recorded for review, never fabricated or blindly redispatched. No real browser/marketplace execution has yet been homologated.

### Verified learning increment
Director receipts now reference the actual persisted recommendation IDs. An explicit observed action can be compared against its baseline snapshot and a later, equal-duration nonoverlapping primary UI window, with the same filters, actual capture receipts and minimum sample. The existing feedback and observational learning engine is reused; Director analysis only uses feedback with a matching verified observation record, and does not reuse unverified playbooks. The action timestamp remains user-declared and the comparison is not proof of causal effect. The new panel accepts snapshot ID and displays the result. Full CI and production marketplace validation are still required.

### Safer recommendation fallback
When verified observational learning marks the highest-ranked strategy as CAUTION, the Director retains its evidence but considers the next eligible recommendation. A fallback must pass the same confidence and margin checks; if none passes, the Director leaves the final action blank. The priority table surfaces the suggested action only when the receipt is eligible for recommendation review. These are local suggestions for human review, not execution or causal proof.
