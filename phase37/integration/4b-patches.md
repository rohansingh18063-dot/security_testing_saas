# Integration note: 4b-patches (Phase 4: fix templates, L2 patches, validation, verification)

Staged under `phase37/`, nothing outside it was touched. Written, not run, not type-checked.

> REVIEW FIXES (Phase 4 review, supersede the text below):
> 1. Worker scope for `internal/remediation/*` is **`remediation`** (not `sandbox`). 4a's `sandbox` scope requires `sandboxRunId` and its controller checks it; sharing the scope would break one side. Add `'remediation'` to `WorkerScope`; token = `{orgId, snapshotId, scope:'remediation'}`.
> 2. Queue: use a separate queue **`remediation-verify`** consumed by audit-worker. Do NOT put `verify-fix` on `sandbox-run`: 4a's sandbox-runner consumes that queue and treats every job as a run with `sandboxToken`. Tests inside verify-fix reach customer code only through 4a's gated run (flag + opt-in + G4 ack + runtime).
> 3. `MODE_B_GATE` binding: provide `{ provide: MODE_B_GATE, useFactory: (g: SandboxGateService) => ({ allowedForOrg: (o) => g.isAllowed(o) }), inject: [SandboxGateService] }` and have `SandboxModule` export `SandboxGateService`. `isAllowed` already fails closed.
> 4. Branch naming is owned by 4c: `audit/fix-<12 hex>`.
> 5. Web contract (4d) differs from these endpoints: see `4d-web-fix-center.md` review section; the integrator must reconcile (`/history` vs `/events`, `/download` vs `/bundle`, `/org/remediation-settings`, `apply` semantics).

## 1. Files to copy into the live repo (same relative path)
`apps/api/db/migrations/0024_remediation.sql`, `apps/api/src/remediation/**`, `packages/shared/src/remediation.ts`,
`workers/audit-worker/src/jobs/verify-fix.ts`, `rules/fix-templates/**`.
Two test files sit in sub-folders of `apps/api/src/remediation/` because 4b owns no other test path; copy them:
- `tests-tenant-isolation/remediation-db.test.ts` -> `tests/tenant-isolation/remediation-db.test.ts` (vitest, uses `./setup/db`, `./setup/findings-seed`)
- `tests-worker/verify-fix.test.ts` -> `workers/audit-worker/src/jobs/verify-fix.test.ts`
All `*.spec.ts` stay in place (jest, API).

## 2. Shared barrel (`packages/shared/src/index.ts`)
`export * from './remediation.js';`
Needs `containsLikelySecret`, `scrubText` (already in mask.ts) and, from 3a, `LlmRequest` (`./llm.js`) exported from the same barrel.

## 3. Nest
- `AppModule`: import `RemediationModule` (`apps/api/src/remediation/remediation.module.ts`).
- The module imports `DbModule`, `StorageModule`, `AuthModule` (exist) and `LlmModule` from `apps/api/src/llm/llm.module.ts`
  (3a). TODO(pin on integration): confirm the real module name and that it exports `LlmGatewayService`.
- Two providers are deliberately bound to safe defaults and MUST be overridden by the integrator:
  - `MODE_B_GATE` (default: always deny). 4a binds the real gate: `FEATURE_MODE_B_ENABLED` AND org opt-in AND recorded G4 acknowledgement.
  - `VERIFY_FIX_QUEUE` (default: 503 `verification_unavailable`). Bind to BullMQ (see section 6).
- Routes (global `/v1` prefix). Public, session + CSRF: `GET remediation/status`, `GET remediation/findings/:findingId/templates`,
  `GET remediation/efficacy`, `GET remediation/bundle?ids=a,b` (zip), `GET remediation/patches`, `GET remediation/patches/:id`,
  `GET remediation/patches/:id/events`, `POST remediation/patches/template`, `POST remediation/patches/ai`,
  `POST remediation/patches/:id/{approve,reject,apply,verify,rollback}`.
  Internal, worker token scope `sandbox`, no CSRF: `GET internal/remediation/patches/:id/job`, `POST internal/remediation/patches/:id/verification`.
- Route order: `bundle` and `efficacy` are static GETs under `remediation/` and cannot collide with `patches/:id`. No ordering change needed.
- Block `/v1/internal/*` at the reverse proxy (as for the other internal routes).
- API image must contain `rules/fix-templates/` (read at boot; an invalid template aborts boot on purpose). Override path with `FIX_TEMPLATES_DIR`.
  Check `apps/api/Dockerfile` copies `rules/`.

## 4. Env (`apps/api/src/config/env.schema.ts`, `.env.example`)
All booleans: the string `true` enables, anything else is off. Read at call time via `process.env` (no ConfigService needed).
| Name | Rule | Fake example | Default |
|---|---|---|---|
| FEATURE_AI_ENABLED | `z.enum(['true','false']).default('false')` | `false` | false (gates L2 patches only; templates need no AI) |
| FEATURE_MODE_B_ENABLED | same | `false` | false (gate G4) |
| FEATURE_REMEDIATION_WRITE_ENABLED | same | `false` | false (PR delivery, built by 4c) |
| FIX_TEMPLATES_DIR | optional string | `rules/fix-templates` | `<cwd>/rules/fix-templates` |
(The first three are shared with other builders; define each once.)

## 5. npm deps
| Package | Where | Why | Version |
|---|---|---|---|
| tar | apps/api | `TarSnapshotFileSource` reads single files from the snapshot tar.gz (worker already pins `^7.4.0`) | TODO(pin on first install); confirm the `Parser` named export, the `entry` event and that Parser inflates gzip itself |
| zod | apps/api, shared | already present | n/a |
No other dependency. ZIP bundle, unified diff and CRC32 are hand-written (no library).
Optional later: a real JS/TS parser behind `ValidateInput.syntax` (TODO(pin on first install): typescript `transpileModule` diagnostics or acorn). Until then JS/TS gets a bracket-balance check and other file types are reported as "not parsed" (skipped, never passed).

## 6. Queue, worker, token scope
- Token scope: `remediation` (not `sandbox`) is added by `integration/WORKER-SCOPE-EDIT.md` (single consolidated edit; do not apply separately). The remediation internal controller uses `@WorkerScope('remediation')`. The token must carry `orgId` and `snapshotId` (= patch `snapshot_id`); both are checked against the patch.
- Queue: enqueue job name `verify-fix` with data `VerifyFixJobData {patchId, orgId, snapshotId, modeB}` (+ the minted token in whatever envelope audit-run uses). Contract queue name is `sandbox-run` (4a). OPEN: share it with 4a's jobs (switch on job name) or use a separate `remediation-verify` queue. 4b assumes it can ride on `sandbox-run`.
- Worker: register `runVerifyFix(data, deps)` from `jobs/verify-fix.ts` for job `verify-fix`. Deps: `api` (a `VerifyFixApi` over the two internal endpoints with the job token; add the two methods to the worker api-client), `createWorkspace` (existing), `getRunner` (existing `runners/index.ts`), `tests` (4a `PatchedTestRunner`; omit until the sandbox exists, tests then report `unavailable`).
- The re-scan uses the EXISTING deterministic runners with a capturing client: nothing is persisted, no real finding changes status.

## 7. Migration
`0024_remediation.sql` (tables: remediation_patches, remediation_approvals, remediation_verifications, remediation_verification_evidence, remediation_events). RLS ENABLE+FORCE, USING+WITH CHECK on `app.current_org_id`, `audit_migrator` policy. Grants: patches SELECT/INSERT + UPDATE of (state, failed_reason, applied_at, verified_at, rolled_back_at, updated_at); the other four SELECT/INSERT only; no DELETE anywhere.
In-database rules: state machine, no `approved`/`applied` without an approval row for the same diff hash by a signed-in owner/admin (`app.current_user_id`, checked in `org_members`; the all-zero system user is refused), dependency and sensitive-path acknowledgements, no `verified` without a `verified` verification having all four evidence kinds, immutable diff, `diff_sha256 = sha256(diff)`, PEM private key block refused, timestamps set by trigger, history events written by trigger.
- Depends on 0002, 0006, 0010. `llm_call_id` has no FK (0021 may land later); it is always NULL for now because `LlmResult` carries no call id. OPEN for 3a: return a call id.
- `org_members.role` CHECK is still `owner|member`. Approving needs `admin` to exist: 7a (0031) widens the roles. Until then only owners can approve (the trigger already accepts `admin`).

## 8. Gate and flag behaviour (all default OFF)
- AI patches: `POST /patches/ai` returns 403 `ai_disabled` before any DB or LLM work when `FEATURE_AI_ENABLED` is not `true`. UI must say so. Even when on: Module 06 findings and any file where `scrubText` would change something are never sent to a model; output must be a bare unified diff for the one evidence file; no new files; lockfiles forbidden; injection screen on output; the model result can never change finding severity/status or a check outcome (the service has no code path that writes `findings`).
- Mode B (tests): runs only if the API passes `modeB:true`, which needs `FEATURE_MODE_B_ENABLED=true` AND `MODE_B_GATE.allowedForOrg(org)`. The gate is re-checked when the result is recorded: a worker claim of passing tests without a current gate is downgraded to `not_run`. Without tests the outcome is `fix_applied` and the patch stays `applied`, never `verified`.
- PR delivery: `delivery:'pull_request'` returns 403 `remediation_write_disabled` unless `FEATURE_REMEDIATION_WRITE_ENABLED=true`; only for GitHub projects; it cannot be marked applied by hand. 4c must: create branch `audit-fix/<finding>-<shortid>` (never default), open the PR with the "AI-generated, human review required" label when `origin='ai'`, then call `RemediationService.markAppliedBySystem(orgId, patchId)` (the DB still demands the approval row). On a `rolled_back` event 4c closes the PR / reverts the branch.
- ZIP delivery: `GET /remediation/bundle` only for approved/applied/verified patches with `zip_bundle` delivery.

## 9. Web menu / UI contract (for the web builder; 4b stages no web files)
- Link "Fixes" -> `/fixes` in the sidebar (Sidebar/ModuleTheme are hub files).
- Page needs a "What is this page?" box, honest empty state, a status banner from `GET /remediation/status` (AI patches off, Tests off, Pull requests off).
- Show `AI-generated` label when `aiLabel` is set. Render `diff` and every string as text only. Show each validation check including skipped ones ("not parsed" is not "passed").
- Verification states shown distinctly: `verified` (green only here), `fix_applied` ("applied, not verified: no tests ran"), `finding_remains`, `regressed`, `new_findings`, `error`. Efficacy: show "no data yet" when percent is null, never 0%.
- Approve dialog sends `diffSha256` of the diff shown, a reason of 10+ characters, and the dependency / sensitive-file confirmations when `newDependencies` or `validation.requiresExtraPathAck` apply.

## 10. CI jobs
- jest: `apps/api` picks up the new specs. vitest: the two copied tests. DB test needs `DATABASE_URL` and `DATABASE_MIGRATION_URL` (same as tenant-isolation).
- Add a CI check that every `rules/fix-templates/*.json` loads (`loadTemplatesFromDir` is exercised by `fix-templates.spec.ts`).

## 11. IMPLEMENTED_MODULES / MODULE_CHECKS
None: remediation is not an audit module and adds no check ids.

## 12. Legally / security sensitive
- Patches are suggestions about customer code; templates rewrite code and AI patches send code to a third-party model (only with `FEATURE_AI_ENABLED`, org LLM policy and the gateway's redaction). Review ToS and data-processing terms before enabling.
- The secret template removes a literal from code only: the UI and rationale say the secret must be rotated. Never present it as "secret removed from history".
- A failed-validation patch stores NO diff text (it may hold a secret or injection payload); only metadata and the validation report.
- Customer code execution (Mode B) stays off until gate G4 passes.

## 13. Assumptions and open questions
1. Finding rule ids in templates (`sql-injection*`, `missing-security-headers*`, `*unpinned*`...) are best guesses, marked TODO(verify) in the JSON. A template is simply not offered until a rule id matches; confirm against `rules/semgrep/**` and the infra rules.
2. Snapshot paths in the tarball are assumed relative to the project root (no top-level folder), matching `findings.file_path`.
3. Verification checks the patched COPY (base snapshot + diff), not the user's real repo. Finding status is deliberately never changed by verification; only a real re-audit resolves a finding.
4. "Finding present" uses `findings.fingerprint` equality; if the fix removes the FIRST of several same-rule occurrences in one file, indexes shift and the result is `finding_remains` (conservative, never a false verified).
5. Four-eyes: the proposer may approve their own patch (small orgs). Add a rule if the owner wants separation of duties.
6. One live patch per finding (partial unique index); reject or roll back to propose another.
7. `ContextRef` shape used in `patch-generator.service.ts` is a guess (`{file,startLine,endLine}`), marked TODO(pin on 3a).
8. Dependency-bump handles npm only (direct dependency bump or `overrides`); Trivy `fixed_version` lists like `1.2.4, 2.0.1` are rejected (user supplies `targetVersion`). Other ecosystems are future templates.
9. No billing, no usage metering and no AI budget code here: the gateway (3a) owns budgets.
