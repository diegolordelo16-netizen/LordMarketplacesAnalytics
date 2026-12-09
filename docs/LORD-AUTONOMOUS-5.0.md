# Lord Analytics 5.0 — Autonomous Intelligence Edition (experimental)
Base: 89273b08a7c634a7e3a7586c3a6ed52e920334e7 (master 4.2.3). Separate branch. No merge, release, or distributed version bump until complete acceptance. Preserve other PRs.

## Audit of reuse boundaries
- ai/director-objectives.ts: seven objectives, bounded specialist selection.
- ai/director-plans.ts: scoped revisioned policies, persistent listing plans, idempotent request IDs, batches of at most ten listings, automatic due queue.
- service.ts: authenticated handlers and processScheduledWork; permission, emergency and limits checks must remain the authority.
- scheduler/task-scheduler.ts: persistent existing task states, retries, browser wait; do not create a competing scheduler.
- director-collections.ts, director-evidence.ts, director-learning.ts: verified context/receipts, comparison across matched windows; learning is observational, not causality.
- db/database.ts: SQLite native, migration checksums, backup and transactions.
- provider-pool.ts, local-ocr.ts, local-qwen.ts: reuse existing policy and local vision; Qwen advisory only, no external fallback added.
- CI: typecheck, tests, production builds, Chromium, CPU inference, OmniParser parity and Windows rollback. No release publication from this branch.
- Existing PRs for competition, voice, Mini Zeus, Qwen and search are separate. No cherry-picks or changes to their branches without explicit review.

## Increment 1: functional pure mission orchestration
Mission input is explicit owner/account, bounded listing selection, cadence, policy revision and opt-in. Preview partitions into existing Director-sized batches, computes deterministic request IDs scoped by owner/account/mission/revision/slot, skips historical backlog and refuses automatic mode when policy disallows it. The approval helper binds fingerprint and slot but is **not an authorization boundary**. Receipt summary refuses incomplete, duplicate or mismatched evidence; only the trusted service can verify receipt contents. No production IPC, DB migration, browser automation, external AI call or background dispatch is wired yet. Seven focused tests added; CI results must be checked, not assumed.

## Acceptance matrix (20 capabilities)
| ID | Goal | Increment 1 / next acceptance |
|---|---|---|
| A01 | Persistent identity | Pending: scoped identity, user-controlled persona |
| A02 | Short/long memory | Pending: SQLite scoped memories, consent, delete/export, restart |
| A03 | Preferences | Pending: confirmed, revisioned preferences; no secrets |
| A04 | Planning | Partial: mission preview; authenticated Director handoff |
| A05 | Delegation | Partial: batches; persistent dependency/receipt mapping |
| A06 | Concurrent tasks | Pending: bounded leases, per-account and global limits |
| A07 | Background service | Pending: existing service integration, opt-in, restart |
| A08 | Browser | Reuse candidate: existing extension; authorized read-only isolated session |
| A09 | Vision | Reuse candidate: DOM/OCR/OmniParser, optional Qwen hypothesis |
| A10 | Recovery | Partial: deterministic retry keys; real crash/restart acceptance |
| A11 | Learn from errors | Pending: verified observations, no unreviewed code changes |
| A12 | Model selection | Reuse candidate: provider pool, local first, policy checks |
| A13 | Skills | Pending: declarative allowlisted tools, sandbox, approval, version rollback |
| A14 | Voice | Reuse candidate: Jarvis; preserve voice PR separation |
| A15 | Monitoring | Partial: cadence preview; authenticated recurring durable dispatch |
| A16 | Proactivity | Pending: evidence-based opportunity alerts, no fabricated values |
| A17 | Review | Partial: conservative receipt summary; actual source verification |
| A18 | Cost controls | Reuse candidate: AI limits; per-mission budget and reconciliation |
| A19 | Human approval | Partial: fingerprint-bound helper; trusted IPC, emergency stop, revocation |
| A20 | Strategy evolution | Reuse candidate: verified learning; outcome benchmark and rollback |

## Gates before merge
Implement authenticated, scoped, default-off integration; verify current permission/policy revision before every dispatch; use existing audit/log and emergency stop. Persistent mission/slot/batch receipt with crash recovery, no duplicates, bounded retries and no catch-up storm. Never execute commands from marketplace pages or model output, expose credentials, publish listings, change prices/campaigns or make purchases. No unapproved external data transfer. Browser only within existing authorized scope. Verify unit, real SQLite restart, Chromium extension, Windows installer and rollback, authenticated commercial tests with actual permitted account, legacy feature/IPC parity, dependency licenses and reproducible hashes. Compare same tasks with Zeus on accuracy, autonomy, cost, latency and human interventions; no claim of parity until measured. Keep 4.2.3 distributable until integrated acceptance, then version all deliverables together.

Open-source direction: reuse Node/TypeScript, SQLite, existing Chromium and vision components; consider Playwright and workflow frameworks only after necessity, license and resource review. No new dependencies in increment 1.

## Increment 2 — persistent local missions
Migration 0913 stores explicit user/account profile preferences, recurring mission definitions and slot/batch links to Director plans. Two authenticated IPC methods and an Agents card. Creation opts in; no mission exists by default. Current policy revision and permissions are checked; initial missions deliberately require local-only Director policies without browser/API evidence collection. Atomic plan creation plus slot mapping, bounded interleaving of existing Director plans, no simultaneous CPU inference. No overlapping cycles, no blind retry, stop cancels pending plans while preserving receipts. SQLite restart integration test with authenticated IPC and scope checks. Profile is structured user-confirmed memory only; not yet applied to voice or reasoning. Full CI and real Windows/UI acceptance remain required; coordinate migration numbering before merge. No new dependencies or release version bump.

## Increment 3 — contextual memory and evidence review
Migration 0914 adds explicit scoped local context notes with revision checks, deletion from the active database and a 100-note bound. Notes are inert, never inserted into prompts, logs or tool commands; backup retention is separate. The existing authenticated IPCs expose notes, three declarative mission templates, operational review lessons derived from actual scheduler pauses, and a conservative review feed derived from persisted Director receipts. Only the latest completed result per listing is considered, with matching scope, snapshot, timestamp, seven-day freshness and confidence required before displaying observed losses/stock. No projected gains or automatic commercial action. UI provides manual remember/forget and template filling; tests cover authorization, scope, persistence, stale revisions and no automatic retry. True simultaneous CPU inference, adaptive model routing, autonomous generation of new skills, automatic context retrieval into reasoning, and browser navigation from recurring missions remain pending. Existing browser collection and provider policies are unchanged. No new dependencies; CI and real Windows acceptance required.

## Increment 4 — bounded browser missions, context recall, personal skills and parallel pilot
Explicit optional browserRead requires current Director collectEvidence policy and execute_task permission, rejects official API evidence, and reuses the verified-route browser queue, existing DOM/OCR/OmniParser/Qwen advisory-only path and its external fallback prohibition. Recurrence waits for queued/claimed collections; 24h queued / 30min claimed expiration causes review, not automatic redispatch. Stop/pause invalidates collection authorization and blocks pending plan steps; old standalone Director plans retain their behavior. Reconciled receipts are considered for opportunity review only with matched scoped snapshot and the existing conservative gates. Context recall is deterministic lexical matching against mission titles, returns scoped inert notes in the UI, does not feed a model or change instructions. Migration 0915 adds personal declarative skill templates with revision/permission checks and delete; saving a skill never creates a mission. Worker-thread pilot splits existing pure specialists into at most two threads, uses memory/time bounds, terminates workers on success/failure, and tests actual thread IDs and parity. It is NOT integrated into persistent Director dispatch, does not run simultaneous SQLite writes and is not a benchmark of speed. No new dependencies. Real seller browser, installed Windows, permission revocation, reconciliation and worker production integration still require acceptance. Preserve previous CI runs by testing this increment in an isolated validation branch.

## Increment 5 — production integration candidate
Build and install a separate bundled local worker; eligible recurring Director steps with two or more specialists capture a validated context via a private rollback sentinel before reservations, calculate concurrently outside SQLite, then reenter the original transaction and recheck owner, mission, policy, evidence fingerprint, emergency stop and operation limits. No async transaction or concurrent writes. On mismatch/failure, existing scheduler pauses; receipts carry actual thread IDs and no external model calls. Legacy plans retain sequential execution; absent worker or one specialist uses existing sequential path. Tests exercise a true SQLite reopen and actual worker receipt. Mission memory is used as conservative human-review gating for declared constraints, with only note references and profile focus persisted, never note text or executable commands. Proposed reusable templates derive from opportunity categories; no autonomous activation. UI shows actual completed/parallel step and Qwen attempt counts (not inferred energy or cost), and offers explicit local PT-BR voice summary with text fallback. No new dependencies. Adaptive general-purpose model routing, natural language dialogue, independent cloud execution, automatic skill code generation and real seller/installed voice validation remain unproven. No release or master merge.

## Increment 6 — close routing, memory, consumption and voice test gaps
Correct mission Qwen accounting: the existing audit stores accountId in after_json, not necessarily the account_id column. Count distinct reservations on scoped collection jobs, including interrupted attempts; report UTC-day usage, inconclusive advice and recorded inference milliseconds, not invented financial cost. Additional mission-only local gate: maximum five Qwen reservations per UTC day per owner/account, and review after three distinct inconclusive jobs in seven days under the same layout and visual-policy revision. Existing OCR-first route, per-job reservation, authorization, and prohibition of external fallback remain. This is adaptive throttling from operational outcomes, not proof of model accuracy or a general model router. Local voice input is restricted to five explicit read-only status intents; uses on-device recognition only when the browser confirms PT-BR support, no language download or network fallback; otherwise typed input. Tests use mocked speech recognition and synthetic audit fixtures (not real commercial evidence), and assert contextual constraint review and real parallel receipts in SQLite. Final live seller/browser and installed speech acceptance are still required. Do not mark the 20 capabilities fully approved based on CI alone. No new dependency, master merge, or publication.
