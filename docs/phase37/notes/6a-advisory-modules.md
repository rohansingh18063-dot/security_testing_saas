# 6a: advisory modules 14 / 17 / 18 and readiness module 21

Everything below is staged under `phase37/` and is build-only (nothing was run). Paths are relative to the repo root.
Migration number used: **0029** only.

## What this adds
- Module 14: business-logic **hypotheses** (deterministic patterns; optional AI-assisted extras). Never a failed check.
- Module 17: backup evidence **checklist** (user evidence + static hints). Status only from supplied evidence.
- Module 18: privacy **evidence** (static data-flow inventory + user attestations). No compliance claim.
- Module 21: readiness **policy engine** (pure verdict function, versioned policy, org policy can only add).
- Rule enforced in code (`enforceAdvisoryOutcome`) AND in the DB (`advisory_no_pass_without_evidence`,
  `advisory_14_never_failed`): an advisory check cannot be `passed` without at least one evidence item.

## 1. Shared barrel (`packages/shared/src/index.ts`)
```ts
export * from './advisory.js';
export * from './readiness.js';
export * from './checks-6a.js';
```
Name check: none of the exported names collide with live exports as far as the live barrel was read; `c` in
checks-6a.ts is file-local. `HypothesisInput`, `EvidenceRef...` are prefixed (`AdvisoryEvidenceRef`) to avoid clashing
with 3c's `EvidenceRef`. Re-verify with `tsc` on merge.

## 2. MODULE_CHECKS / IMPLEMENTED_MODULES / modules.ts
- `checks.ts`: `import { MODULE_CHECKS_6A } from './checks-6a.js';` then `...MODULE_CHECKS_6A` inside `MODULE_CHECKS`.
  Module `'21': []` is deliberate: an empty (truthy) list stops the generic MANDATORY `21_module` check being added,
  because module 21 is derived after check coverage is computed. `checks.test.ts` still passes (it only iterates entries).
  OPEN: any code that assumes every module plans at least one check should be re-read (reports, coverage).
- `modules.ts`: `IMPLEMENTED_MODULES` add `'14', '17', '18', '21'`. Update `plan.test.ts` literal
  (`['06','05','01','13','09','10','03','04', ...]`). `plannedPhase: 6` entries already exist for all four.
  Module 21 should be last in plan order (it is derived at finish, so order is not functionally required).
- Profiles: add `'17','18','21'` to the profiles that should run them; `'14'` only where static analysis runs. Owner decision.

## 3. Nest modules (apps/api/src/app.module.ts imports)
`AdvisoryModule` (`./advisory/advisory.module`), `ReadinessModule` (`./readiness/readiness.module`).
FinishHooksModule must stay global (both hooks register in `onModuleInit`, same as `ApplySuppressionsHook`).

## 4. Finish hooks (order is load-bearing)
| order | name | does |
|---|---|---|
| 19 | `advisory-checks` | writes `check_results` for 14/17/18 itself, mirrors to `advisory_check_results` |
| 20 | (live) checks + scores | its insert is `ON CONFLICT DO NOTHING`, so the order-19 rows win; without order 19 the generic rule "completed with no findings is passed" would wrongly pass advisory modules |
| 25 | `readiness-verdict` | evaluates module 21 from all `check_results`, stores `readiness_verdicts` once |
Do not renumber. No edit to `CheckResultsService` is needed.
Scores: module 21 has no check rows, so it does not enter scores. Advisory checks are `mandatory=false`.

## 5. Worker
- `workers/audit-worker/src/runners/index.ts`: `import { advisoryRunners } from './advisory/index.js';` then
  `for (const r of advisoryRunners) registry.set(r.moduleId, r);`
- `workers/audit-worker/src/api-client.ts` (hub): add to the `ApiClient` interface and implementation
  ```ts
  postAdvisory(auditId: string, body: AdvisoryIngestRequest): Promise<void>;
  // impl
  async postAdvisory(auditId, body) { await call('POST', `${auditPath(auditId)}/advisory`, body, Math.max(o.timeoutMs ?? 15_000, 60_000)); },
  ```
  Until then the runner fails the module with a clear `tool` error (never a clean result).
- Worker token scope: existing `'audit'` (no new scope). Runners are static: no container, no network, no LLM call.

## 6. API surface
Public (session, CSRF on POST), all under `/v1`:
`GET advisory/overview?projectId`, `POST advisory/evidence`, `POST advisory/evidence/:id/withdraw`,
`POST advisory/business-rules`, `POST advisory/hypotheses/:id/review`,
`GET readiness?auditId`, `GET readiness/policy`, `POST readiness/policy`.
Internal (worker token scope `audit`, bound to the audit, `@SkipCsrf`): `POST /v1/internal/audits/:id/advisory`.
- main.ts body parser: `/v1/internal/audits/:id/advisory` limit **6 MiB** (`ADVISORY_MAX_BODY_BYTES`), same style as the
  architecture route. Keep `/v1/internal/*` blocked at the proxy.
- Route order: controllers use static first segments `advisory` and `readiness`; no `:id` route above them is needed.

## 7. Env vars / flags
No new variable. Uses `FEATURE_AI_ENABLED` (declared by 3a; default `false`, only the literal `'true'` enables it).
- Gate: AI assist for module 14 runs only if `FEATURE_AI_ENABLED === 'true'` AND `ADVISORY_LLM_PORT` is provided.
  Deterministic hypotheses, evidence, privacy inventory and readiness work with AI off (the default).
- If the API has a typed config service, replace `advisory-flags.ts` reads with it.
- Fake example for `.env.example`: nothing new.

## 8. npm deps
- `fast-check` (devDependency of `apps/api`, optional): TODO(pin on first install). Tests use plain seeded loops and do
  not require it. No runtime deps added (`zod`, `pg`, `@nestjs/*` already present).

## 9. LLM gateway adapter (3a dependency)
Provide `ADVISORY_LLM_PORT` mapping to `LlmGatewayService.complete`:
`{ orgId, auditId, purpose: 'module_assist', system, messages: [{role:'user', content: user}], maxOutputTokens, contextRefs: [] }`
returning `{ text, model }`, or `null` when the gateway blocks (tier, budget, redaction `blocked`).
What the model receives: org business-rules text (a person wrote it) and the scanner's signal list (category, kind, file
path, line numbers, snippet hash). **No code and no secret values.** Output goes through `parseAiHypotheses`: only 5 known
fields are copied, every evidence ref must equal a scanner-found ref, confidence is capped at medium, origin/model/prompt
version are set by us, max 20 items. Injected instructions cannot change severity, status or outcome: no such code path
exists in the module (AI rows are only inserted into `advisory_hypotheses`, which no other table reads for severity).
AI hypotheses are labelled `AI-generated` in the DTO (`label`, derived from `origin`).

## 10. Web (not staged here: no web path was assigned to 6a)
A page must be built from the DTOs in `packages/shared/src/advisory.ts` and `readiness.ts`. Required content:
- Every page starts with a "What is this page?" box. Render text only (evidence titles, notes, attestations are user text).
- Show `disclaimers.*` from `GET advisory/overview` verbatim (legal wording, see section 12).
- Checklist slots with status `evidence_current | evidence_expired | no_evidence`; label user items "supplied by you, not
  verified". Show a warning "do not paste passwords or keys" on every text field (server also rejects secret-like text).
- Hypotheses: badge "Hypothesis, needs human review"; badge "AI-generated" when `label` is set; evidence file:lines; buttons
  confirm/dismiss -> `POST advisory/hypotheses/:id/review`. Say plainly that review does not change any finding.
- Readiness: show `result.label`, `result.statement`, blockers, recommended gaps and **unassessed scope** (never hide it);
  list policy version. Never display the words "production ready", "secure" or "compliant".
- Sidebar: "Evidence" (`/advisory`) and "Readiness" (`/readiness`); light pastel themes for 14, 17, 18, 21 in `ModuleTheme`.
- Honest empty states: no verdict row => "Module 21 was not selected, or the audit has not finished" (the API returns 404 with that text).

## 11. CI
No new job. `ci.yml` unit job already runs vitest across the workspace; new specs are `*.spec.ts` (api) and `*.test.ts` (worker).
Migration lint/RLS check (if one exists) must accept the `DO $$ ... FOREACH` loop in 0029 for RLS/grants.

## 12. Legally sensitive
`LEGAL_REVIEW_WORDING` in `packages/shared/src/advisory.ts` (privacy, inventory, attestation, hypothesis, backup disclaimers)
is marked TODO(legal review before launch). The product never says a project complies with GDPR/CCPA or any law; module 18
output is "evidence for review". Business-rules text, evidence notes and attestations are stored customer text: treat as
personal/confidential data in the privacy policy and retention plan.

## 13. Security notes
- Tables: RLS ENABLE+FORCE, USING+WITH CHECK on `app.current_org_id`, SELECT+INSERT only for `audit_app`; column-level UPDATE
  only for `revoked_at/revoked_by` (evidence, one-time, trigger enforced) and review columns (hypotheses). No DELETE grants.
- Cross-tenant parent check trigger (`advisory_check_parent`) as in 0019.
- Signals store file path, lines and a sha256 of the line, never a snippet. Worker never logs paths or text.
- Worker walk: no symlink following, size/file/depth caps, binary skip; truncation sets `truncated` so "no signals" is not absence.
- Free text rejected when it looks like a credential (`advisory-text-guard.ts`); links must be `https` and a signed-URL-looking
  query (`token=`, `key=`, ...) is rejected. File-kind evidence is deferred (DB supports it; API enum excludes it until an
  upload route sets `object_key` server-side).

## 14. Open questions
1. Should "backups verified" (17 restore test) be a mandatory blocker for paid plans? Built-in v1 lists it as recommended.
2. Org policy creation is open to owner and member (no role gate); should it be owner-only? (role field is on `AuthUser`.)
3. File evidence upload endpoint (storage prefix `tenants/<org>/advisory/...`) and virus-scan path: not built.
4. When a person confirms a hypothesis, should it open a normal finding? Currently it stays `not_assessed` with reason
   `human_confirmed_follow_up_needed` and does not touch findings.
5. Other builders' mandatory checks (02, 11, 19, 20, 12 ...) enter the verdict automatically through the plan's `mandatory`
   flag (policy floor); decide if any should also be named in the built-in policy.
6. `audit_modules.result_summary.truncated` is read by hook 19: confirm the worker summary reaches that column unchanged.
7. Regex patterns (backup tools, analytics package names, PII field names) are marked in comments as unverified vocabularies.
8. Whether module 21's verdict should also consider open finding severities (current: check outcomes only, per brief).
