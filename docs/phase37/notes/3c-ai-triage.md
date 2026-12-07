# Integration note: 3c-ai-triage (Phase 3: triage, explanations, correlation, narratives)

Everything is staged under `phase37/`. Nothing here was built, run or tested. AI is OFF by default (`FEATURE_AI_ENABLED=false`).

## 1. Files to copy (path relative to phase37/ = path in repo)
`apps/api/src/ai/**` (17 source files + 7 specs), `apps/api/db/migrations/0022_ai_annotations.sql`, `packages/shared/src/ai-annotation.ts`, `workers/audit-worker/src/jobs/ai-triage.ts`, `tools/ai-metrics/**`.

## 2. Shared barrel (`packages/shared/src/index.ts`)
`export * from './ai-annotation';`
Exports: `AI_LABEL`, `AI_FEEDBACK_REASONS`, `AI_TRIAGE_QUEUE`, `AiFeedbackRequestSchema`, `AiFeedbackValueRequestSchema`, `AiExplainRequestSchema`, `AiTriageBatchRequestSchema`, `AiRunStateRequestSchema`, and the types `AiAnnotationDto`, `AiAnnotationKind`, `AiConfidence`, `AiTriageSuggestion`, `AiEvidenceRef`, `AiAnnotationSection`, `AiAvailability`, `AiAvailabilityCode`, `FindingAiResponse`, `AuditNarrativeResponse`, `AuditNarrativeFacts`, `AuditAiStatusResponse`, `AiRunState`, `AiTriageJobData`, `AiTriagePlanResponse`, `AiBatchResultResponse`, `AiStopReason`.
- Name deviation from the fixed contract: the contract says `EvidenceRef`; it is exported as `AiEvidenceRef` to avoid a barrel clash with other builders. Same fields (file, startLine, endLine, snippetHash).
- DTO additions beyond the contract (all additive): `auditId`, `sections`, `suggestion` (+ `triageSuggestion`, same value, the name the web app 3e reads), `relatedFindingIds`, `groupKey`, `myFeedback`. `findingId` is `null` for the audit-level narrative.
- `ai-annotation.ts` imports only `zod`. It does not depend on 3a's `llm.ts`.
- Needs from 3a (`phase37/packages/shared/src/llm.ts`): `LlmRequest`, `LlmResult` (used by `prompts.ts` and `ai-triage.service.ts`). `LlmRequest.contextRefs` elements are cast from `{kind, findingId, file, startLine, endLine, hash}`. TODO(pin on first install): align with 3a's real `ContextRef` shape.

## 3. Nest modules to import (`apps/api/src/app.module.ts`)
`AiModule` (from `./ai/ai.module`). It imports `AuthModule`, `DbModule`, `LlmModule` (3a: must export `LlmGatewayService`, file `apps/api/src/llm/llm-gateway.service.ts`, module file assumed `llm/llm.module.ts`) and `FinishHooksModule`. Import after the module that registers finding promotion and scores (order is by the hook `order` field, so file order is not critical).
Optional providers the integrator may add inside `AiModule.providers` (both are `@Optional`):
- `{ provide: AI_SNIPPET_SOURCE, useExisting: <3b context builder> }` gives prompts real code lines (tree-sitter slices). Without it prompts hold finding metadata and the scanner's masked evidence only.
- `{ provide: AI_POLICY_PORT, useExisting: <adapter over 3a policy service> }` (`isAiAllowed(client, orgId): Promise<boolean>`) lets the finish hook skip early with reason `policy_blocked`. Without it the hook enqueues and the gateway refuses on the first call, then the job ends with `policy_blocked`. Content is never sent in either case.

## 4. Env vars (`apps/api/src/config/env.schema.ts`, `.env.example`)
| Name | Rule | Fake example | Default |
|---|---|---|---|
| `FEATURE_AI_ENABLED` | read as the exact text `true`; anything else is OFF | `false` | `false` |
No other env var is added by 3c. Read at call time with `process.env` (same style as `worker-token.ts`); also add it to the zod schema as `z.enum(['true','false']).default('false')` so a typo fails at boot instead of silently meaning off. `WORKER_TOKEN_SECRET` (existing, >= 32 chars) also seeds the per-input prompt delimiter (see section 12).
Worker process needs the same `FEATURE_AI_ENABLED` and `API_INTERNAL_URL` (existing).

## 5. npm deps
None new. Uses `zod`, `pg`, `bullmq`, `ioredis`, `@nestjs/*` already present in `apps/api`. `tools/ai-metrics` devDeps are `tsx`, `typescript`, `vitest`, `@types/node` copied from `tools/accuracy-harness` (versions mirror it; TODO(pin on first install) to the workspace's pinned versions). Running `pnpm install` adds the new workspace package to `pnpm-lock.yaml` (`tools/*` is already in `pnpm-workspace.yaml`).

## 6. Registrations
- **Migration:** `0022_ai_annotations.sql` (number reserved for 3c). Needs 0006, 0010. Creates `ai_annotations`, `ai_feedback`, `ai_triage_runs` (all append-only, RLS ENABLE+FORCE, `audit_app` gets SELECT+INSERT only, sequence USAGE for the two bigserial tables). Uses `NULLS NOT DISTINCT` (PostgreSQL 15+, already required by 0008).
- **Worker token scope:** `'ai'` is added by the single consolidated edit in `integration/WORKER-SCOPE-EDIT.md` (do not edit worker-token.ts separately). `AiQueueProducer` signs `{ orgId, scope: 'ai', auditId }`; the internal controller requires `req.worker.auditId === :auditId`.
- **Queue:** `ai-triage` (constant `AI_TRIAGE_QUEUE` in shared). Producer is `AiQueueProducer` (own, lazy Redis connection; the shared `QueueService` is not edited). Job options: 3 attempts, exponential backoff 10 s, `jobId = ai-triage-<auditId>` (idempotent), 5 s start delay (lets the finish transaction commit).
- **Worker (`workers/audit-worker/src/main.ts`):**
  ```ts
  import { startAiTriageWorker } from './jobs/ai-triage.js';
  const aiWorker = process.env.FEATURE_AI_ENABLED === 'true'
    ? startAiTriageWorker({ connection, apiBaseUrl: cfg.API_INTERNAL_URL, concurrency: 1 }) : null;
  // add `aiWorker?.close()` to the shutdown Promise.all, and `aiTriage: aiWorker !== null` to the start log
  ```
  `connection` is the existing IORedis instance (BullMQ requires `maxRetriesPerRequest: null`, which it already has).
- **Finish hook:** `AiTriageHook` (`name 'ai-triage'`, `order 30`) registers itself in `onModuleInit` through `AuditFinishHooksRegistry`. It runs inside the finish transaction but only writes one `ai_triage_runs` row and enqueues; no model call, no network wait in the transaction. Runs after findings promotion (10) and checks+scores (20).
- **Runners / IMPLEMENTED_MODULES / MODULE_CHECKS:** none. 3c adds no module and no checks (AI output never creates a check outcome).
- **Main.ts:** nothing. The `v1` prefix and global CSRF guard already apply; internal controller uses `@SkipCsrf()`.

## 7. Endpoints (all under `/v1`)
Public (session + CSRF):
- `GET /findings/:id/ai` -> `FindingAiResponse` (works with the flag off: stored notes stay readable, `availability` explains empty states)
- `POST /findings/:id/ai/explain` body `{}` (strict, no user text) -> `AiAnnotationDto`. Guarded by `AiEnabledGuard` (409 `ai_disabled`), refuses module 06 (400), 30 per user per hour (429), budget stop (402), invalid model output (422, nothing stored)
- `GET /audits/:id/ai/narrative` -> `AuditNarrativeResponse` (200 with `narrative: null` when none; facts are the engine's counts)
- `GET /audits/:id/ai/status` -> `AuditAiStatusResponse`
- `POST /ai/annotations/:id/feedback` body `{ rating:'up'|'down', reason?, comment? }` (reason required for down; comment screened for credentials)
- `POST /findings/:id/ai/:annotationId/feedback` body `{ value:'helpful'|'not_helpful' }` (alias for the web app 3e brief)

Internal (worker token scope `ai`, bound to the audit, `AiEnabledGuard`, no session/CSRF): `POST /internal/ai/audits/:auditId/{plan,triage,correlate,narrative,state}`.

Route order: no literal route precedes a param route here. `findings/:id/ai*` has more segments than `FindingsController`'s `findings/:id` and differs from `findings/:id/actions/:action`. Mount `AiModule` anywhere. Block `/v1/internal/*` at the proxy (already required).

## 8. Web (for 3e; no web code in this workstream)
Assumptions 3e's note made, and how 3c answers them (3e note: `integration/3e-web-ai.md`):
- Feedback path and body: provided as the alias route above.
- `triageSuggestion`: provided (same value as `suggestion`).
- Narrative "404 means none": 3c returns 200 with `narrative: null` and an `availability` object instead. 3e should treat both as "no narrative"; otherwise tell me and I switch to 404.
- Narrative evidence refs: narrative `evidence` is `[]` by design; the cited findings are `relatedFindingIds` and per-paragraph `sections[].findingIds`. Render those as links.
- Evidence with `file` starting `finding:` means the finding had no file location; show it as "the finding record".
- `canRequestExplanation` tells the UI whether to show the "Explain this" button.
No menu link is needed from 3c.

## 9. CI jobs
Add to the unit-test job: API specs under `apps/api/src/ai/**` (jest, existing runner). Add `tools/ai-metrics` `typecheck` and `test` (vitest) to the same place `tools/accuracy-harness` runs. Add a red-team corpus gate later (see section 12).

## 10. Gate behaviour (what is enforced where)
`FEATURE_AI_ENABLED=false` (default) is enforced in four places, each with a written test (`ai-gates.spec.ts`): `isAiEnabled()` (strict `'true'`), `AiEnabledGuard` on the explain and every internal route, an `assertEnabled()` at the top of every `AiTriageService` entry point (no gateway or DB call when off), and the finish hook (records `skipped / feature_disabled`, enqueues nothing). The worker is not even started when the flag is off. The UI-facing text when off is `AI_DISABLED_MESSAGE` ("AI assistance is switched off for this installation..."). Other gates (Mode B, remediation write, live scan, billing) are not touched by 3c.

## 11. Product-principle checks (what proves each)
- AI never changes severity/status/outcome: the validated annotation type has no such field, the SQL in `ai/` writes only `ai_annotations|ai_feedback|ai_triage_runs` (static scan + behavioural test in `ai-immutability.spec.ts`), `audit_app` has no grant on those tables beyond SELECT+INSERT, the migration blocks UPDATE for everyone.
- Prompt injection: customer text only inside a delimited untrusted block in the user message; injection patterns flagged by name; flagged input can only produce `needs_review / low`; a "likely false positive" needs real confidence (high for high/critical severity); strict zod schemas reject extra keys (a model cannot add `severity`); evidence aliases not in the provided context reject the whole answer; links, markup, code blocks, credential-like text, outcome-change phrases and verdict phrases are rejected.
- Narrative never states a verdict: verdict language is rejected; facts shown next to it come from the engine (`AuditNarrativeFacts`); the narrative prompt carries the engine facts as trusted context and forbids verdicts.
- Secrets: module 06 findings are never sent to a model (excluded in SQL by bound parameter, again in the plan, again on explain). Every context line passes `containsLikelySecret` before the gateway's own redaction. Feedback comments are screened. Nothing logs finding text; logs carry purposes and ids only.
- Tenant data only through `DbService.withTenant`; all SQL is bound parameters; every new table is RLS ENABLE+FORCE with USING+WITH CHECK; annotation inserts verify parents belong to the same org.
- Label: `label` is the literal `'AI-generated'` in the DTO, a DB CHECK, and in `availability` text.
- Honest empty states: `availabilityFor` returns distinct codes (`feature_disabled`, `not_run_yet`, `policy_blocked`, `budget_exhausted`, `excluded_module`, `not_assessed`, `run_failed`); none implies the finding is fine.

## 12. Legally / security sensitive, assumptions and open questions
1. **Data leaving the platform:** with AI on, finding titles, descriptions, scanner-masked evidence and (when 3b binds a snippet source) code lines are sent to the provider chosen by 3a's policy tier. Counsel and the DPA must cover this before G3. Default tier must stay `zdr_only`.
2. **Prompt delimiter seed:** the per-input delimiter and canary are `HMAC(WORKER_TOKEN_SECRET, 'ai-prompt-seed|' + inputHash)`, so the gateway response cache can still hit while the repository author cannot predict the delimiter. If a separate `AI_PROMPT_SEED_SECRET` is preferred, change `promptSeed()` default in `prompt-safety.ts` (one line). Question: acceptable to reuse the worker secret?
3. **Gateway error codes:** `classifyGatewayError` reads only `err.code` and matches the substrings `budget`, `policy|tier|blocked|not_allowed`, `disabled`. TODO(pin on first install): align with 3a's real error class. Unknown errors are rethrown (job retry), never treated as a stop.
4. **Gateway cache for measurement:** repeatability needs the response cache bypassed. TODO(3a): a measurement-only switch (off in production).
5. **Retries:** invalid model JSON is retried at most twice with only the field-level problem fed back (never the model's own text). Each retry is a billed call; budgets in the gateway apply.
6. **Retention of AI rows:** annotations cascade-delete with their finding/audit/org (source deletion and account closure keep working because DELETE is not trapped). No separate retention job. Question: do annotations need their own retention period in docs/11?
7. **Role for on-demand explain:** any logged-in member can call it (it costs money). The per-user hourly cap is a constant (30). Question: should it be owner-only until budgets exist in the UI?
8. **No worker test file:** the staging rule limited 3c to `workers/audit-worker/src/jobs/ai-triage.ts`, so `ai-triage.test.ts` for the job is not written. `createAiApi` takes an injectable `fetchImpl` and `processAiTriage` takes an `AiTriageApi`, so it is testable with fakes. Integrator or the test owner to add: stop on budget, `ai_disabled` -> `disabled`, re-plan once when `totalOpen` is 0.
9. **Red-team corpus in CI** (docs/08 section 3, item 7, docs/12 Phase 3 acceptance): `prompt-safety.spec.ts` and `ai-immutability.spec.ts` hold a first corpus. A fixture-file corpus in `fixtures/` with a CI gate is left to the accuracy owner.
10. **Policy-hook timing:** the hook enqueues before the finish transaction commits (5 s delay covers it; the worker re-plans once if it sees no findings). If the transaction rolls back, the job finds nothing and completes empty.
11. `ai_annotations.input_hash` includes severity and scanner confidence. A change to either (a new scan) produces a new annotation row instead of reusing an old one. Intended.
12. Correlation stores one row per member finding so `GET /findings/:id/ai` shows its group without a join table.
13. Not built (out of 3c scope): Module 02/11/19/20 AI-assisted checks (other builders), patches (4b), settings UI (3e), the gateway and policy (3a), tree-sitter slices (3b).
