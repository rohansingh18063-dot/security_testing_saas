# Phases 3 to 7: integration plan

Status: PLAN ONLY. Nothing here has been merged, compiled, installed or run. Written by reading the 20 builder notes in `phase37/integration/`, the Phase 3 reviewer result, the REVIEW blocks inside the Phase 4 notes, and spot checks of the staged tree and the live repo (`apps/api/db/migrate.ts`, `.github/workflows/ci.yml`, `worker-token.ts`, the finish-hook registry and hooks, `runners/index.ts`, `modules.ts`, the shared barrel names).

Limits of this plan (read first):
- The reviewer result handed to me contained Phase 3 in full. Phases 4 to 7 reviewer verdicts were not in my input; for those I relied on the builders' own notes and the review blocks already pasted into 4a, 4b, 4c and 4d. Re-run review for 5, 6, 7 before merging them.
- The staged tree has about 740 files. I read every integration note and sampled code to confirm contracts. I did not read every file.
- The name-clash check (section 2, C1) covered top-level `export const|type|interface|function|class|enum` names in `phase37/packages/shared/src` against each other and against the live shared package. It did not cover `export { }` lists, Nest class names or DI tokens.

---

## 1. Merge steps

### 1.0 Principles
- Merge in dependency order (below). After every step the repo must still boot with ALL feature flags unset. That is the only acceptable intermediate state.
- Copy rule: every file under `phase37/<path>` goes to `<path>` unchanged, EXCEPT the files listed in 1.3 (fixes to staged files) and 1.4 (hub edits to live files). Do not copy `phase37/integration/`, `phase37/INTEGRATION-PLAN.md`, `phase37/README.md`.
- No commit is made by this plan.

### 1.1 Order of work

| # | Step | Why this position |
|---|---|---|
| 0 | Branch. Run the existing suites once on clean main to get a baseline (Phase 1: 85, Phase 2: 201). | Regressions must be attributable. |
| 1 | Apply the shared-package fixes in 1.3 (C1 rename, C2 no-op migration). | Both would fail CI or tsc on first contact. |
| 2 | Copy `packages/shared/src/*` new files, then edit the barrel (1.4.1). Typecheck `@audit/shared` alone. | Everything else imports it. |
| 3 | Edit `worker-token.ts`, decorator, exception filter, env schema (1.4.2 to 1.4.5). | Four new worker scopes and boot-time env rules are needed before any controller compiles. |
| 4 | Copy migrations 0021 to 0034 (plus the 0023 no-op). Apply from scratch twice. | Table existence is needed by every service spec that touches a DB. |
| 5 | Copy API modules in the order of 1.5 and register them in `app.module.ts` in that order. | Cross-module imports (7b imports 5a and 3a files). |
| 6 | Copy worker code, rules, fixtures, infra, tools. Apply worker hub edits (1.4.9 to 1.4.12). | Semgrep rule folders must not be absorbed by module 01 (C16). |
| 7 | Copy web code. Apply web hub edits (1.4.15). HOLD the pages listed in section 2 (C8, C9, C10, C11) until their adapters exist. | Four web libraries call endpoints that do not exist. |
| 8 | Copy docs. Edit CI (1.4.17). | Last, so CI changes reference files that exist. |

### 1.2 Copy map (phase37 path -> repo path, same relative path)

| Area | Paths |
|---|---|
| shared | `packages/shared/src/{llm,ai-context,ai-annotation,checks-3d,sandbox,remediation,github-write,live-targets,live-results,checks-5b,advisory,readiness,checks-6a,reports-pdf,sso,rbac,crypto-keys,billing,notifications,monitoring,compliance}.ts` (21 files) |
| migrations | `apps/api/db/migrations/00{21,22,24,25,26,27,28,29,30,31,32,33,34}_*.sql` (13 files; 0023 is a new no-op, see 1.6) |
| API modules | `apps/api/src/{llm,ai,t2,sandbox,remediation,github-write,live-targets,live-results,advisory,readiness,reports-pdf,sso,rbac,crypto-keys,residency,billing,notifications,monitoring,compliance,support-access}/**` |
| audit-worker | `workers/audit-worker/src/{ai,jobs,runners/t2,runners/breadth,runners/live,runners/advisory}/**` |
| new worker packages | `workers/sandbox-runner/**` (`@audit/sandbox-runner`), `workers/live-runner/**` (`@audit/live-runner`) |
| tools | `tools/ai-metrics/**` |
| rules | `rules/semgrep/{auth,errors,reliability,ai-security,test-audit,breadth}/**`, `rules/fix-templates/**` |
| fixtures | `fixtures/injection-corpus/**` |
| infra | `infra/sandbox/**` |
| web | `apps/web/src/{app,components,lib}/**` (see HOLD list in section 2) |
| docs | `docs/{llm-gateway,sandbox-gate-G4,github-write-scope,live-gate-G5,sso,key-management,soc2-readiness,operational-readiness-checklist}.md` |
| test files that live in odd folders (4b) | `apps/api/src/remediation/tests-tenant-isolation/remediation-db.test.ts` -> `tests/tenant-isolation/remediation-db.test.ts`; `apps/api/src/remediation/tests-worker/verify-fix.test.ts` -> `workers/audit-worker/src/jobs/verify-fix.test.ts`. Delete the two source folders after moving. |

### 1.3 Fixes to staged files (do these during step 1; all are small)

1. (done in staging) `remediation.ts` 4b pair renamed to `VERIFICATION_EVIDENCE_KINDS` / `VerificationEvidenceKind`. `compliance.ts` keeps the names (conflict C1).
2. (done in staging) `0023_reserved_noop.sql` added (conflict C2).
3. (done in staging) 3e org opt-in: `settings/ai/page.tsx` now has the opt-in checkbox sending `aiEnabled` (PUT /org/ai-settings already supported it; column `org_ai_settings.ai_enabled` exists in 0021).

### 1.4 Hub-file edits, grouped by file (exact additions)

**1.4.1 `packages/shared/src/index.ts`** add, in this order (llm first because others import it):
```ts
export * from './llm.js';
export * from './ai-context.js';
export * from './ai-annotation.js';
export * from './checks-3d.js';
export * from './sandbox.js';
export * from './remediation.js';
export * from './github-write.js';
export * from './live-targets.js';
export * from './live-results.js';
export * from './checks-5b.js';
export * from './advisory.js';
export * from './readiness.js';
export * from './checks-6a.js';
export * from './reports-pdf.js';
export * from './sso.js';
export * from './rbac.js';
export * from './crypto-keys.js';
export * from './billing.js';
export * from './notifications.js';
export * from './monitoring.js';
export * from './compliance.js';
```
Use the same suffix style as the live barrel (some builders wrote it without `.js`; match the live file). `ai-annotation.ts` re-exports `AiConfidence` and `AiTriageSuggestion` from `ai-context.ts` (reviewer fix), so both barrel lines are safe.

**1.4.2 `apps/api/src/worker-auth/worker-token.ts`** (single edit for 3a, 3c, 4a, 4b, 5a):
- `WorkerScope` becomes `'detect' | 'audit' | 'delete' | 'github' | 'ai' | 'sandbox' | 'remediation' | 'live'`.
- `WorkerTokenPayload` gains `sandboxRunId?: string` (UUID check, same as `projectId`); encode and verify must carry it.
- Add the four scopes to the allow-list in `signWorkerToken` and in `verifyWorkerToken`.
- Per-scope required fields (reject at sign and verify): `ai` needs `auditId`; `sandbox` needs `sandboxRunId`; `remediation` needs `snapshotId`; `live` is org-bound only (no extra field); `github` unchanged.
- Add cases to `worker-token.spec.ts`: each new scope verifies only on routes decorated with that scope; an `audit` or `github` token cannot call any new internal route; a `sandbox` token without `sandboxRunId` is rejected.
- Then remove the casts: `'sandbox' as never` in `sandbox-internal.controller.ts`, `'remediation' as never` in `remediation` internal controller, and the `as unknown as Parameters<...>` in `sandbox-queue.service.ts`.

**1.4.3 `apps/api/src/worker-auth/worker-scope.decorator.ts`**: ensure its `Scope` type is the exported `WorkerScope`.

**1.4.4 `apps/api/src/common/http-exception.filter.ts`**
- 503 passthrough table (fixed text; everything else stays `internal_error`):
  `github_not_configured`, `ai_disabled` ("AI features are switched off"), `ai_provider_unavailable`, `live_scan_disabled`, `verification_unavailable` (4b).
- 4xx: confirm the custom-code branch allows these codes (3a): `ai_not_enabled_for_org, policy_blocked, standard_not_accepted, redaction_blocked, budget_exceeded, invalid_request, output_rejected`. 7a/7c/7d codes already match `^[a-z][a-z0-9_]{1,63}$` and pass.

**1.4.5 `apps/api/src/config/env.schema.ts` and `.env.example`**: see the env table in 1.7. Important: 7b's modules throw at boot on missing config (`DEPLOYMENT_REGION` required; `KEY_PROVIDER=local-dev` needs `LOCAL_KEK_KEYS`). Merging 7b without adding fake dev values to `.env.example` and the dev compose file will stop the existing Phase 1/2 stack from starting. Add them in the same commit.

**1.4.6 `apps/api/src/app.module.ts`** imports, in this order:
`LlmModule.register()` (plain, no real HTTP client; safe) , `AiModule`, `T2Module`, `SandboxModule` (must export `SandboxGateService`), `RemediationModule` (with `MODE_B_GATE` and `VERIFY_FIX_QUEUE` overrides, see C7), `GithubWriteModule` (only after the C5 adapter exists), `LiveTargetsModule`, `LiveResultsModule`, `AdvisoryModule`, `ReadinessModule`, `ReportsPdfModule` (after `ReportsModule`), `SsoModule`, `RbacModule`, `SsoAdminModule`, `CryptoKeysModule.register({})`, `ResidencyModule`, `BillingModule`, `NotificationsModule`, `MonitoringModule`, `ComplianceModule`, `SupportAccessModule`. `FinishHooksModule` stays global. `AuthModule` needs `forwardRef(() => SsoModule)` (7a).

**1.4.7 `apps/api/src/main.ts`**
- Before `useBodyParser('json', ...)`: `app.use('/v1/webhooks/billing', express.raw({ type: '*/*', limit: '1mb' }));` (7c).
- Body limit 6 MiB for `/v1/internal/audits/:id/advisory` (6a, `ADVISORY_MAX_BODY_BYTES`).
- Confirm `app.set('trust proxy', ...)` for the real deployment (7a rate limits key on `req.ip`).
- Request logging must not capture bodies of `POST /v1/org/byok-keys` (7b).

**1.4.8 API files**
- `apps/api/src/audits/audits.module.ts`: `exports: [AuditsService]` (7c monitoring).
- `apps/api/src/audits/audits.service.ts` `create()`: after `computePlan`, `await this.plans.assertAuditRunAllowed(client, user.orgId)` (7c). No-op while billing is off. Check for an import cycle `BillingModule <-> AuditsModule <-> MonitoringModule`.
- `apps/api/src/overview/check-results.service.ts` (3d, REQUIRED): `deriveModuleChecks` early return to `deriveT2Checks(mod, facts.t2RuleCounts ?? {})` for `T2_MODULE_IDS`; `deriveAndStore` loads `loadT2RuleCounts` for those modules. Without it a project with uncovered languages is labelled `passed`.
- `apps/api/src/github/webhook.service.ts` (4c): optional ctor param `GithubWriteWebhookService`, `case 'pull_request'` in the event switch; `GithubModule` imports `GithubWriteModule`. Subscribe the GitHub App to Pull request events (App setting, owner action).
- `apps/api/src/reports/reports.service.ts` (6b): `list()` add `AND r.format <> 'pdf'`; `loadRow` add `AND format <> 'pdf'` so the generic download answers 404 for PDFs. Export the private `buildManifest` and delete the copy in `reports-pdf` (drift risk).
- `apps/api/src/auth/auth.service.ts`, `auth.controller.ts`, `auth.module.ts`, `session.guard.ts`, `packages/shared/src/auth.ts` (7a items 1 to 4): login gate after password check and before `mfa_enabled`, `mfa_enrolment_required` result, `forwardRef` or a `LOGIN_GATE` token. Decision needed on `SessionGuard.assertSessionAllowed` (enrolment routes must stay reachable).
- Migrate existing `@Roles('owner')` routes to `@RequirePermission` (7a item 5). Until done, custom roles do not restrict those routes. Each migrated route must map to a permission NOT in `DEFAULT_MEMBER_PERMISSIONS`.
- `apps/api/src/db/db.service.ts`: widen the comment on `withoutTenant` (7c uses it for four SECURITY DEFINER functions).
- `LlmModule.register({ keyResolver })` (7b item): a small class delegating `operatorKey` to 3a's `EnvApiKeyResolver` and `byokKey` to `ByokSecretsService`. Do this wiring only when AI is to be enabled; default `register()` fails BYOK closed.
- Metering (7c with 3a): after each non-cached gateway call record `llm_cost_micros` via `UsageService.record` keyed by the `llm_calls` row id. 3a must expose that id.
- First-data hook: `ResidencyService.lockRegion(orgId)` in the ingest path storing an org's first snapshot (7b).

**1.4.9 Shared `checks.ts` and `modules.ts`**
- `checks.ts`: spread `T2_MODULE_CHECKS` (02, 11, 19, 20, 12), `MODULE_CHECKS_5B` (07, 08, 15) and `MODULE_CHECKS_6A` (14, 17, 18, and `'21': []`). For module 12 add the three execute-mode ids from 4a (`tests_executed`, `tests_pass`, `coverage_measured`, all `mandatory: false`) to the same entry, and keep 3d's three. For 15 there is no static entry, so no concatenation is needed (see C15).
- `modules.ts` `IMPLEMENTED_MODULES`: add `'02','11','19','20','12','07','08','15','14','17','18','21'`. Update `plan.test.ts` literal. Profiles: owner decision which profiles run 17, 18, 21 and 14; 07, 08, 15 only run with a live target.

**1.4.10 Semgrep: keep rules out of module 01 (REQUIRED, C16)**
- `workers/scanners/semgrep/src/adapter.ts` parse loop: skip rule ids whose last dot segment starts with `t2-`; skip ids for which `breadthRuleOf(id) !== null` (6b). One filter, both rule families.
- `workers/audit-worker/src/runners/appsec.ts`: same filter before posting.
- `workers/audit-worker/src/runners/appsec/language-scan.ts`: do not report module 01 `not_applicable` for a Java/Go-only repo if the breadth pack applies (6b 8.3).

**1.4.11 `workers/audit-worker/src/runners/index.ts`**
```ts
import { authzRunner, errorsLoggingRunner, reliabilityRunner, aiSecurityRunner, testAuditRunner } from './t2/index.js';
import { createLiveRunners } from './live/index.js';
import { advisoryRunners } from './advisory/index.js';
registry.set('02', authzRunner); registry.set('11', errorsLoggingRunner); registry.set('19', reliabilityRunner);
registry.set('20', aiSecurityRunner); registry.set('12', testAuditRunner);
for (const [id, r] of createLiveRunners()) registry.set(id, r);   // 07, 08, 15
for (const r of advisoryRunners) registry.set(r.moduleId, r);       // 14, 17, 18, 21 if present
```

**1.4.12 Worker main, api-client, package.json**
- `workers/audit-worker/src/main.ts`: start the AI worker only when `FEATURE_AI_ENABLED === 'true'` (3c snippet); start a `remediation-verify` consumer (C4) running `runVerifyFix`; add both to shutdown.
- `workers/audit-worker/src/api-client.ts`: `postAdvisory(auditId, body)` (6a, 60 s timeout floor); the two `VerifyFixApi` methods (4b: job fetch and verification post).
- `workers/audit-worker/package.json`: `"@audit/live-runner": "workspace:*"`; `web-tree-sitter` and a grammar package are OPTIONAL (loaded by variable-specifier dynamic import); pin on first install. `apps/api/package.json`: `tar` (4b, pin on first install). `pnpm-workspace.yaml` already globs `workers/*` and `tools/*`; `pnpm-lock.yaml` changes on install.

**1.4.13 Finish hooks** (registered by their modules; do not edit the registry). Resulting order: 10 findings-promotion, 19 advisory-checks, 20 checks-scores, 25 readiness-verdict, 30 ai-triage and 30 source-retention-zero (live; tie broken by name, `ai-triage` first), 40 billing-usage, 50 notifications. Do not renumber (C18, C19).

**1.4.14 Infra and scripts**: `scripts/build-scanner-images.{sh,ps1}` add the four live images (5b), keep the sandbox image out of default builds (4a); compose profile `sandbox` for the sandbox-runner (not in default `up`); an operator-created docker network `audit-live-egress` with host firewall rules (5b, not code). `apps/api/Dockerfile` must copy `rules/fix-templates/` (4b boots from it and aborts on an invalid template). `.dockerignore`: exclude `fixtures/injection-corpus`.

**1.4.15 Web hub files**
- `components/Sidebar.tsx`, `components/ModuleTheme.ts`: `fixes` href -> `/remediation`; `MODULE_SUBLINKS.settings` add `/settings/ai`, plus the nine enterprise links (`ENTERPRISE_LINKS`, only for pages that are actually merged); `MODULE_SUBLINKS.reports` `/readiness`; `architecture` `/advisory`; `MODULE_ALIASES` add `/advisory` -> architecture, `/readiness` -> reports; Performance gets `/live-targets`; add menu entries for `/security/{authz,errors-logging,reliability,ai-security,tests}` (3d; there is no page yet, see section 2 C33, so add links only when pages exist). Use existing theme keys; confirm `settings-cyan-200` exists in the Tailwind tokens (7e).
- `components/AppShell.tsx` `BARE_PATHS` and `middleware.ts` `PUBLIC_PATHS`: add `/methodology`, `/status` (7d). `middleware.ts` protected list: add `/ai`, `/settings/ai`, `/remediation`, `/live-targets`, `/readiness`, `/advisory`, and the settings pages if it enumerates paths.
- `app/fixes/page.tsx`: replace with `redirect("/remediation")`.
- `app/findings/[id]/page.tsx`: mount `AiAnnotationPanel` after Evidence, before Severity; read `file/startLine/endLine` search params for highlight (3e 1 and 2).
- Overview page and `app/audits/[id]/page.tsx`: mount `AuditNarrativeCard` only when an audit id exists.
- `components/reports/ReportsList.tsx` and `app/reports/[id]/page.tsx`: `PdfDownloadButton`, only when the PDF route is available (6c; see C10 for the URL mismatch).
- Login: SSO and `/login/mfa`, `/login/mfa-enrol` pages are owned by nobody (C33).

**1.4.16 Repo hygiene (3b)**: `eslint.config.js` and `.prettierignore` ignore `fixtures/injection-corpus/**`; `.editorconfig` exemption for `*.src.txt`; allow-list the folder in gitleaks (CI and self-scan) and in any bidi/non-ASCII pre-commit check.

**1.4.17 `.github/workflows/ci.yml`**
- Existing `tenant-isolation` job: migration list gains 0021-0034 (it already checks contiguity, see C2); add all new tables to the RLS matrix; add cases for `support_access_grants`/`support_access_actions`, the five 0031 tables (`sso_login_states` must be unreadable by `audit_app`), the six 0028 tables, the 0033 tables.
- Existing `semgrep-rules` job: it tests `rules/semgrep` and `api-routes`. Run `semgrep --validate` on each new folder first; a broken unvalidated rule in a folder the job already scans would fail the existing job (C16).
- New or extended jobs: semgrep tests per folder `auth errors reliability ai-security test-audit` and `breadth/java`, `breadth/go`; `pnpm --filter @audit/sandbox-runner typecheck test`; `pnpm --filter @audit/live-runner test`; `tools/ai-metrics` typecheck and test beside `accuracy-harness`; audit-worker vitest becomes REQUIRED for any change under `workers/audit-worker/src/ai/**`, `fixtures/injection-corpus/**` or a prompt version (3b); check that every `rules/fix-templates/*.json` loads (4b); optional manual image-build workflow for the four live images. Do NOT run the sandbox escape suite or any live tool in default CI.

### 1.5 API module copy and registration order
`llm` -> `ai` -> `t2` -> `sandbox` -> `remediation` -> `github-write` -> `live-targets` -> `live-results` -> `advisory` -> `readiness` -> `reports-pdf` -> `sso` -> `rbac` -> `crypto-keys` -> `residency` -> `billing` -> `notifications` -> `monitoring` -> `compliance` -> `support-access`.
Hard imports to respect: `ai`, `remediation`, `crypto-keys`, `residency` need `llm`; `remediation` needs `sandbox` (gate export); `live-results` and `residency` and `crypto-keys` need `live-targets` (`ip-policy`, `target-validator`, `dns-port`, `KillSwitchService`, `LiveTargetsRepo`); `github-write` needs the remediation patch source; `rbac` needs `sso`; `sso-admin` needs both; `support-access` needs `compliance` (`StaffTokenGuard`); `monitoring` needs `AuditsService`.

### 1.6 Migrations (apply order is the file order)

| No. | File | Owner | Needs | Notes |
|---|---|---|---|---|
| 0021 | `llm` | 3a | 0007 (`set_updated_at`), orgs, users, roles | Schedule `SELECT llm_debug_purge();` at least hourly |
| 0022 | `ai_annotations` | 3c | 0006, 0010 | append-only; `NULLS NOT DISTINCT` needs PG 15+ (already required by 0008) |
| 0023 | `reserved_noop` | integrator | none | New. 3d reserved 0023 and did not use it, but CI requires contiguous numbers from 0001 (ci.yml lines 143-160) |
| 0024 | `remediation` | 4b | 0002, 0006, 0010 | approve trigger checks `org_members.role` in owner/admin; `admin` only exists after 0031 |
| 0025 | `github_write_prs` | 4c | 0002, 0003, 0006, 0016 | `patch_id` has NO FK to 0024; add one in a later migration |
| 0026 | `sandbox_runs` | 4a | 0002, 0006 | append-only, advisory locks |
| 0027 | `live_targets` | 5a | 0002, 0006 | two SECURITY DEFINER functions; `live_kill_leases(NULL, ...)` kills all orgs and is callable by `audit_app` (review) |
| 0028 | `live_results` | 5b | 0007, 0027 | six tables, append-only |
| 0029 | `advisory_readiness` | 6a | 0019 pattern | `DO $$ ... FOREACH` loop: the RLS lint must accept it |
| 0030 | `report_pdf` | 6b | 0012 | replaces the `reports.format` CHECK by definition |
| 0031 | `sso_mfa_rbac` | 7a | 0002-0005, 0013 | widens roles; owner-grant and last-owner triggers; breaks seeds (below) |
| 0032 | `tenant_keys_residency_byok` | 7b | 0002 | two definer functions returning org ids |
| 0033 | `billing_notifications_monitoring` | 7c | 0006 | only plan `free` seeded; four definer functions |
| 0034 | `compliance_support_status` | 7d | 0001-0003 | five GLOBAL tables with `USING (true)` (exception, reviewer to accept) |

Consequences to handle in the same change: seeds and `tests/rls` fixtures that insert `org_members` rows with role `owner` as `audit_app` fail after 0031 (`owner_required`); direct delete or demote of a sole owner fails (`last_owner`); org deletion must delete the organisation first; 7d support tables have no cascade from `organizations`, so deleting an org with support history is refused (retention owner must know); `apps/api/src/rbac/migration-0031.spec.ts` reads the SQL by relative path.

### 1.7 Environment variables (defaults; items marked OFF default to disabled)

API (`env.schema.ts` plus `.env.example`; boolean flags are read as the exact string `true`):

| Name | Default | Notes |
|---|---|---|
| `FEATURE_AI_ENABLED` | `false` OFF | zod `enum(['true','false']).default('false')` so a typo fails boot |
| `LLM_CONFIG_JSON` | unset | required only when AI is on; boot refuses if on and invalid |
| `LLM_KEY_<VENDOR>` (named by `providers[].apiKeyEnv`) | unset | secret |
| `FEATURE_MODE_B_ENABLED` | `false` OFF | gate G4 |
| `SANDBOX_G4_REPORT_REF` | unset (gate closed) | opaque pen-test report id |
| `SANDBOX_REGISTRY_PROXY_URL` | unset | offline installs |
| `FEATURE_REMEDIATION_WRITE_ENABLED` | `false` OFF | |
| `FIX_TEMPLATES_DIR` | `<cwd>/rules/fix-templates` | |
| `FEATURE_LIVE_SCAN_ENABLED` | `false` OFF | gate G5 |
| `LIVE_SCAN_GLOBAL_KILL` | unset | fail-closed polarity: anything except empty or `false` stops everything |
| `LIVE_OPERATOR_TOKEN` | unset (route 404) | min 32 chars |
| `LIVE_DNS_SERVERS` | unset | |
| `SSO_ENCRYPTION_KEY` | unset | needed before any org saves SSO config; must differ from `MFA_ENCRYPTION_KEY` in production |
| `API_PUBLIC_URL` | unset | SSO redirect URI base; reuse if present |
| `KEY_PROVIDER` | `local-dev` | `cloud-kms` needs the KMS adapter (stub) |
| `LOCAL_KEK_KEYS`, `LOCAL_KEK_CURRENT` | none | REQUIRED for local-dev; refused when `NODE_ENV=production`; dev value must be obviously fake |
| `KMS_KEY_ID`, `KMS_KEY_MODE` | none, `shared` | |
| `CRYPTO_DEK_CACHE_TTL_SECONDS`, `CRYPTO_DEK_MAX_AGE_DAYS`, `CRYPTO_ROTATION_BATCH`, `CRYPTO_ROTATION_INTERVAL_MINUTES` | 300, 90, 50, 360 | |
| `CRYPTO_ROTATION_JOB_ENABLED` | off OFF | |
| `LLM_SELF_HOSTED_ALLOWLIST`, `LLM_SELF_HOSTED_ALLOW_HTTP` | empty, off | operator only |
| `DEPLOYMENT_REGION` | none, REQUIRED | boot fails without it |
| `DATA_REGIONS_ENABLED`, `DEFAULT_DATA_REGION` | = `DEPLOYMENT_REGION` | |
| `RESIDENCY_ENFORCEMENT` | `record_only` OFF | |
| `REGION_STORAGE_BUCKETS`, `RESIDENCY_QUEUE_MODE` | empty, `cell` | |
| `FEATURE_BILLING_ENABLED` | `false` OFF | |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | unset | all three Stripe values or "not configured" |
| `APP_BASE_URL` | unset | https origin |
| `NOTIFY_SECRET_KEY` | unset | without it webhook destinations cannot be created |
| `NOTIFICATIONS_DISPATCHER_ENABLED` | `true` | delivery loop; only delivers to destinations that exist |
| `MONITORING_ENABLED` | `false` OFF | |
| `STAFF_API_TOKENS` | empty (staff routes refuse) | `label:sha256hex:roles`; secret class |
| `NEXT_PUBLIC_ACCURACY_REPORT_URL` (web) | unset | https only |

Worker only (not in the API schema): `AI_TREE_SITTER_WASM_DIR`; `LIVE_EGRESS_NETWORK`, `LIVE_WORKER_TOKEN` (placeholder, C26), `LIVE_IMAGE_{LIGHTHOUSE,ZAP,AXE,K6}`, `LIVE_ZAP_USER`, `LIVE_TMP_DIR`, `LIVE_PAGE_PATHS`; sandbox-runner: `SANDBOX_WORKER_ENABLED` (false), `SANDBOX_RUNTIME` (gvisor), `SANDBOX_ALLOW_PLAIN_DOCKER` (false), `SANDBOX_IMAGE`, `SANDBOX_SECCOMP_PROFILE`, `SANDBOX_APPARMOR_PROFILE`, `SANDBOX_REGISTRY_NETWORK`, `SANDBOX_MAX_SNAPSHOT_BYTES`, `SANDBOX_CONCURRENCY`. Reused existing: `WORKER_TOKEN_SECRET` (also seeds the 3c prompt delimiter, an owner question), `SCANNER_IMAGE_SEMGREP`, `RULES_DIR`, `REPORT_URL_SECRET`, `MFA_ENCRYPTION_KEY`, `API_INTERNAL_URL`, `DOCKER_BIN`.

Flags that default to false/off: `FEATURE_AI_ENABLED`, `FEATURE_MODE_B_ENABLED`, `FEATURE_REMEDIATION_WRITE_ENABLED`, `FEATURE_LIVE_SCAN_ENABLED`, `FEATURE_BILLING_ENABLED`, plus `MONITORING_ENABLED`, `CRYPTO_ROTATION_JOB_ENABLED`, `SANDBOX_WORKER_ENABLED`, `RESIDENCY_ENFORCEMENT=record_only`.

### 1.8 Queues and worker scopes

| Queue | Producer | Consumer | Notes |
|---|---|---|---|
| `ai-triage` | 3c `AiQueueProducer` (own Redis connection) | audit-worker, only when AI flag on | 3 attempts, `jobId=ai-triage-<auditId>`, 5 s delay |
| `sandbox-run` | 4a `SandboxQueueService` | `@audit/sandbox-runner` on dedicated hosts only | attempts 1 |
| `remediation-verify` | 4b | audit-worker | NOT `sandbox-run` (C4) |
| `monitoring-rescan` | 7c scheduler | inside the API process, only when `MONITORING_ENABLED=true` | attempts 1 |
| (none) | 5b | live runs are ordinary module runners | no `live-scan` queue |

| Scope | Binds to | Used by |
|---|---|---|
| `ai` | `auditId` | 3a `internal/ai/{complete,budget}`, 3c `internal/ai/audits/:auditId/*` |
| `sandbox` | `sandboxRunId` | 4a `internal/sandbox/runs/:id/{claim,result,error}` |
| `remediation` | `snapshotId` | 4b `internal/remediation/patches/:id/{job,verification}` |
| `live` | org only | 5a `internal/live/{authorize,heartbeat,finish}`, 5b `internal/live-results/*` |
| `audit` (existing) | `auditId` | 3d, 6a `internal/audits/:id/advisory` |

Proxy: block `/v1/internal/*` and `/v1/staff/*` from public traffic; only `/v1/webhooks/billing` (and the GitHub webhook) is public inbound; rate-limit `GET /v1/public/status`.

---

## 2. Conflicts and contract mismatches found, with decisions

| ID | Conflict | Decision |
|---|---|---|
| C1 | `EVIDENCE_KINDS` and `EvidenceKind` exported by both `remediation.ts` (4b) and `compliance.ts` (7d). Two `export *` lines would be TS2308. Found by my name scan; reviewers did not report it. | Rename the 4b pair to `VERIFICATION_EVIDENCE_KINDS` / `VerificationEvidenceKind`. Only `remediation.ts` and `apps/api/src/remediation/**` use it (grep showed no other users). |
| C2 | 3d note says "free 0023". CI step "Numbers must start at 0001 and be contiguous" fails on a gap. The reviewer wrote "0023 stays free". | Add `0023_reserved_noop.sql`. `migrate.ts` itself has no contiguity rule (it sorts a 4-digit prefix), so this is a CI-only constraint. Alternative: renumber 0024-0034, rejected because docs and notes reference the numbers. |
| C3 | Four builders each ask to edit `WorkerScope` (3a/3c `ai`, 4a `sandbox`, 4b `remediation` after review, 5a `live`) and 4a adds `sandboxRunId`. | One edit (1.4.2) with per-scope required fields. 4b's note text saying `sandbox` is superseded by its own review block. |
| C4 | 4b first said verify jobs ride on `sandbox-run`; 4a's runner treats every job there as a run with `sandboxToken`. | Separate queue `remediation-verify`, consumed by audit-worker. Tests inside verify reach customer code only through 4a's gated run. |
| C5 | 4c `GithubWriteModule` requires `APPROVED_PATCH_SOURCE` and wants `REMEDIATION_STATE_SINK`; no staged 4b file implements either (checked: only 4c files mention them). The module is designed not to boot without it. | Write the adapter as a new file in `apps/api/src/remediation/` after merge (loads patch with real status, recorded approval, post-diff file list at the audited commit, `touchesCiPaths`, origin, evidence refs without snippet text). Do not import `GithubWriteModule` in `AppModule` until it exists. With `FEATURE_REMEDIATION_WRITE_ENABLED=false` nothing is lost. | STAGED FIX: see remediation-patch-source.ts.
| C6 | Branch naming: 4b note `audit-fix/<finding>-<shortid>`, 4c `audit/fix-<12 hex>`. | 4c owns branch creation: `audit/fix-<12 hex>`. Default and protected branches are refused by `isProtectedBranchName`. |
| C7 | 4b `MODE_B_GATE` defaults to always deny; `VERIFY_FIX_QUEUE` defaults to 503. | Bind `MODE_B_GATE` with a factory over `SandboxGateService.isAllowed` (fails closed). Bind `VERIFY_FIX_QUEUE` to BullMQ `remediation-verify`. Leave both unbound if Phase 4 is merged without gates ready. |
| C8 | BLOCKER from 4d review: the Fix Center web contract does not match 4a/4b/4c. State vocabulary (`suggested...` vs `proposed|approved|applied|verified|failed|rolled_back`), `/history` vs `/events`, `/download` vs `/bundle`, `apply` semantics (PR vs mark applied), `/org/remediation-settings` does not exist, approve body (`confirmedBranch` vs `diffSha256`), roles. | HOLD `apps/web/src/{app,components,lib}/remediation/**` until a web adapter is written. Mapping source of truth is the API: flags from `GET remediation/status`; Mode B from `GET sandbox/gate` and sandbox opt-in routes; PR write from `GET github/write/status`; approve body `{diffSha256, reason, dependencyAck, extraPathAck}`; PR from `POST remediation/patches/:id/pull-request`. Keep the two safe properties the UI already has: missing settings means everything off, and no "verified" without evidence. Hide the page links (and keep `/fixes` as is) until then. |
| C9 | 5c guessed paths: `/live-targets/*`, `/live-targets/settings`, `POST /live-targets/kill-switch`, `GET /live-targets/audit-log`, `GET /live-results?projectId=` with `{lighthouse, load, zap, accessibility, estimates}`. Real 5a/5b: `live/settings`, `PUT live/settings/opt-in`, `PUT live/settings/kill-switch`, `GET|POST live/targets`, `GET live/audit`, `GET live-results/audits/:auditId` returning `runs[]`. | Adapt only `lib/live/api.ts` (it is the only file with paths) plus a mapper from `runs[]` per audit to the panel inputs; the 5b shape is the one backed by tables. HOLD the `performance/page.tsx` overwrite and `live-targets/page.tsx` until then. 5c's provenance rules stay (measured needs environment and date). ZAP findings come from the normal findings API (module 07), not live-results. |
| C10 | 6c guessed: `GET readiness?projectId`, `advisory/summary`, `advisory/business-logic`, `backup-evidence`, `privacy-evidence` with PATCH, `GET /reports/:id/pdf`. Real 6a/6b: `GET readiness?auditId`, `readiness/policy`, `advisory/overview`, `POST advisory/evidence`, `evidence/:id/withdraw`, `business-rules`, `hypotheses/:id/review`; PDF is `POST reports/pdf`, `GET reports/pdf/:id/link`, `.../download?token=`. Evidence in 6a is append-only (withdraw, not edit); 6c has PATCH. | Adapter in `lib/advisory/advisory-api.ts` and `PdfDownloadButton`. Edit becomes "supply new evidence, withdraw old". Keep 6c's verdict rule (worse of server and derived; unknown or literal "ready" ignored). HOLD pages until adapted. |
| C11 | 7e guessed almost every path: `/org/sso`, `/org/sso/test`, `/org/roles`, `/org/keys`, `/billing/overview`, `/notifications/settings`, `/notifications/webhooks`, `/monitoring/schedules` (cadence daily/weekly/monthly), `/org/support-access`, `/compliance/evidence`, `/compliance/gaps`, and flag-off as 503 `*_disabled`. Real: `sso/config`, `mfa-policy`, `rbac/*`, `org/{encryption,byok-keys,llm-endpoints,residency}`, `billing/{plans,subscription,usage,invoices}`, `notifications/destinations`, `monitoring/schedules` (interval-based), `support-access/{scopes,grants,actions}`. The compliance evidence API is STAFF-token only (7d); no customer endpoint exists. 7c disabled billing answers 200 with `billingEnabled:false`, not 503. | Adapt `lib/enterprise/api.ts` and `types.ts` page by page. Merge order by readiness: roles, security (MFA), sso, billing, notifications, monitoring, keys and residency, support-access. DO NOT merge `/settings/compliance`: it would show operator-internal SOC 2 data to customers through an endpoint that does not exist and risks a "compliant" impression. Treat flag-off by reading `billingEnabled`/`enabled` fields, not only 503. |
| C12 | 3e review (Phase 3): fixed `STANDARD_TERMS_VERSION` (now `2026-12-v1`), 503/409 `ai_disabled` handling, adapters to 3a's real DTOs. NOT fixed: no UI control for the per-org opt-in `aiEnabled` (default false), and the page shows the default tier as chosen while the org is off. | Required fix before AI can be turned on for any org: opt-in checkbox, `aiEnabled` through `adaptSettings` and `toApiUpdate`, copy "AI is off for your organisation until you tick this". Safe by default as is. Also 3a open question 1 (page owner) is answered: 3e. |
| C13 | 3e treats narrative "404 = none"; 3c returns 200 with `narrative: null` and an `availability` object. Narrative evidence refs carry no finding id. | UI handles both. Narrative citations use `relatedFindingIds` and `sections[].findingIds` as links (3c design). |
| C14 | Two classes named `AiEnabledGuard`: `llm/ai-enabled.guard.ts` (503) and `ai/ai-enabled.guard.ts` (409). | Keep both (different folders, different status by design; 3e accepts both). Imports: 7b imports the `llm` one. Never import by bare name from a barrel. |
| C15 | 5b says module 15 may already be registered by 3d. 3d builds 02, 11, 19, 20, 12 only; the live registry has no 15. | No collision today. Register only the live 15 runner. If a static 15 appears later, compose static then live and concatenate `MODULE_CHECKS['15']`. |
| C16 | `RULES_DIR` mounts the whole `rules/semgrep`, so module 01 would absorb `auth/errors/reliability/ai-security/test-audit` (rule ids `t2-*`) and `breadth/` rules as module 01 findings. Also the existing `semgrep-rules` CI job scans `rules/semgrep`, so unvalidated new rules can break an existing job. | Filter in the adapter and AppSec runner (1.4.10), one rule for both families. Validate every new rule folder before merging them into the scanned tree. Long-term cleaner option (separate mounts) deferred. |
| C17 | Nobody posts breadth (Java/Go) findings: 3d runners for 02/11/19 mount only their own folders; 6b assumes they consume `partitionByBreadthModule`. | FIXED in staging: `runners/breadth/breadth-runner.ts` (`withBreadth`), register per integration/6b-pdf-breadth.md. Original text: gap. Until a runner for 02/11/19 mounts `breadth` and posts its bucket, Java/Go repos are reported `not_assessed` for those modules. That is honest; do not describe Java/Go as covered. Follow-up task. |
| C18 | Finish hook order 30 is used by live `source-retention-zero` and by 3c `ai-triage`. The registry sorts by order then name, so `ai-triage` runs first. 3c enqueues with a 5 s delay; retention-zero may delete raw source before the AI job reads it. | Acceptable: the AI job then has no snippets and sends finding metadata only (nothing leaves that was not already allowed). Documented, no change. |
| C19 | 6a hook order 19 (advisory checks) must precede 20 (generic derivation, `ON CONFLICT DO NOTHING`); readiness 25 must follow 20; 3d T2 derivation happens inside 20. | Keep numbers as built: 10, 19, 20, 25, 30, 40, 50. |
| C20 | 6a sets `MODULE_CHECKS['21'] = []` to avoid the generic mandatory `21_module` check. Code that assumes at least one check per module may misbehave. | Merge as built; read reports/coverage code for that assumption during the test stage. |
| C21 | 4b approval needs role `admin`, which exists only after 0031 (7a). 4a gate steps are owner-only; 7a adds `sso.enforce` owner-only. | Until 0031 is applied only owners can approve (trigger already accepts admin). Merge 0031 before enabling remediation. |
| C22 | 7b imports 5a files (`ip-policy`, `target-validator`, `dns-port`) and 3a `ai-enabled.guard`; 7b BYOK resolver needs a delegating class; no 3a hook yet for per-org self-hosted endpoints. | Merge order handles the imports. Per-org endpoints are stored and validated but NOT used by the gateway until 3a gets a `LlmEndpointService.resolveForUse` hook (open, section 6). |
| C23 | 5a: `live_kill_leases(NULL, ...)` kills all orgs and is callable by `audit_app`. | Code-review rule: only `KillSwitchService.setGlobalKill` may pass NULL. Security review item before G5. |
| C24 | 6b `buildManifest` is a copy of a private function; PDF and other formats could drift. | Export the original, delete the copy (1.4.8). |
| C25 | 5b requires 5a leases to carry `audit_id` equal to the request `auditId`; 5a `authorize` accepts it as optional. | Runners always send it; add a specific test that a lease without `audit_id` makes ingest return 403. |
| C26 | 5b live worker token: `LIVE_WORKER_TOKEN` env placeholder, `live` scope is org-bound only (no audit id). | Stub. Design: the API mints a short-lived token per audit job. Until then live runners report `not_assessed / live_token_missing`. |
| C27 | `AI_LABEL` (3c) and `AI_GENERATED_LABEL` (3a) are two constants with the same value. | Keep both; names do not clash. Prefer `AI_GENERATED_LABEL` in new code. |
| C28 | Legacy `org_policies.llm_policy` and `monthly_ai_budget_cents` overlap with `org_ai_settings` (3a). | Retire the legacy Settings field after `/settings/ai` ships. Not a merge blocker. |
| C29 | 7c: new `MonitoringModule` needs `AuditsService` export; possible cycle with `BillingModule`. | Edit in 1.4.8; resolve cycle with `forwardRef` only if tsc reports one. |
| C30 | 3c prompt delimiter seeded from `WORKER_TOKEN_SECRET` (reuse of a secret). | Owner question; one-line change in `prompt-safety.ts` if a separate `AI_PROMPT_SEED_SECRET` is wanted. |
| C31 | 4a: no reaper for a run left `running` by a crashed runner. | Open item: add a timeout sweep before G4. |
| C32 | 4a/3d: Module 12 execute checks are exposed by `GET sandbox/runs/:id/checks` but nobody writes them into `check_results`. | Follow-up: finish hook or Module 12 service maps them. Until then they are display-only. |
| C33 | Web gaps with an API but no page: T2 module pages `/security/{authz,errors-logging,reliability,ai-security,tests}` (3d, data from `GET security/t2/:moduleId`); Mode B "Run tests in sandbox" page (4a); login pages for SSO, `/login/mfa`, `/login/mfa-enrol` (7a); customer support-access page works against the wrong API (C11); live "run scan" button (5c open question 2). | Unowned. List as follow-up work; do not add sidebar links to pages that do not exist. |

---

## 3. Gate and flag register

Status of every item below: NOT MET. Nothing in this repo satisfies any gate. Turning a flag on in a real environment before its evidence exists is a policy violation, not a config change.

### 3.1 Gates

| Gate | Unlocks | Evidence required | Status | Who must act |
|---|---|---|---|---|
| G3 Design-partner beta (AI on real customer code) | `FEATURE_AI_ENABLED=true` with real customer repos; Standard tier acceptance by an org | Injection corpus passes with no severity/status effect; redaction tests show zero seeded secrets outbound; policy-gate matrix passes; measured FP reduction vs baseline recorded; repeatability metric; cost per audit within budget; UI test that AI output is always labelled and evidence-linked; external review of ingestion; DPA and sub-processor sign-off with each LLM vendor; security questionnaire pack; counsel review of `STANDARD_TERMS_TEXT` and tier copy | NOT MET | Owner (decisions, vendor contracts), lawyer (DPA, terms), external security reviewer |
| G4 Enable remediation (Mode B and L3) | `FEATURE_MODE_B_ENABLED`, `SANDBOX_G4_REPORT_REF`, sandbox runner, Module 12 execute checks, verification with tests, `FEATURE_REMEDIATION_WRITE_ENABLED` | Independent sandbox escape test passed (report id recorded); remediation suite (docs/10 5.8) all green incl. apply-without-approval fails and default-branch push impossible; pen-test findings closed; hosting for sandbox hosts decided (gVisor vs Firecracker); legal wording for the Mode B risk acknowledgement (`noticeVersion`); GitHub write App decision (separate App recommended) and a test-repo verification of tree/branch/PR calls | NOT MET | Owner (hosting, App decision), independent pen-tester, lawyer |
| G5 Live-scan enable | `FEATURE_LIVE_SCAN_ENABLED`, modules 07, 08, 15 live runs, Performance Center data | Live-safety suite (docs/10 5.10) green; legal sign-off on k6 (AGPL) and ZAP packaging; `G5_ACK_TEXT` approved by counsel; unverified, private, metadata and localhost targets rejected (tests, then real DNS-rebinding trial); load caps and kill switch tested; operator egress network with firewall rules in place; tool versions pinned and real sample outputs captured; abuse-contact process | NOT MET | Owner, lawyer, operator (egress firewall), security reviewer |
| G6 GA | `FEATURE_BILLING_ENABLED` (plus pricing decision), public launch, SOC 2 marketing claims (none allowed before an auditor) | Operational readiness checklist complete (docs/11 section 11, `docs/operational-readiness-checklist.md` is intentionally unfinished); external pen-test closed; restore test evidence; per-tenant key rotation test; billing accuracy tests; accuracy report published; SOC 2 readiness gap assessment reviewed by an auditor | NOT MET | Owner, external pen-tester, auditor, lawyer |

### 3.2 Flags

| Flag | Default | Unlocks | Evidence before enabling | Gate | Status | Who |
|---|---|---|---|---|---|---|
| `FEATURE_AI_ENABLED` | false | All AI routes, finish hook, AI worker, AI patches, module assist, BYOK and endpoint routes. Still needs per-org opt-in (`org_ai_settings.ai_enabled`) and a tier-eligible provider | G3 list; `LLM_CONFIG_JSON` valid; real HTTP client wired (currently `not_wired`); C12 fix | G3 | not met | owner, lawyer |
| `FEATURE_MODE_B_ENABLED` | false | Customer code execution. Runs only if flag AND `SANDBOX_G4_REPORT_REF` AND org opt-in AND org acknowledgement of the current reference, re-checked at request, claim and runner start | G4 list | G4 | not met | pen-tester, owner, lawyer |
| `FEATURE_REMEDIATION_WRITE_ENABLED` | false | GitHub PR delivery: opt-in per org, owner, live GitHub check of contents+pull_requests write, approved patch with a recorded approval, never default branch | G4 list, 4c open question 6 checks on a test repo, ack text reviewed | G4 | not met | owner, lawyer |
| `FEATURE_LIVE_SCAN_ENABLED` | false | Target registration and verification, live leases, live runners | G5 list | G5 | not met | owner, lawyer, operator |
| `FEATURE_BILLING_ENABLED` | false | Stripe checkout and portal, webhook, plan enforcement | G6 items for billing; plans and prices decided; Stripe DPA; tax, refund, proration policy; pinned Stripe API version | G6 | not met | owner, lawyer |
| `MONITORING_ENABLED` | false | Scheduler and rescan worker | Terms say scheduled rescans are authorised by the schedule creator; UI says it rescans the latest stored snapshot only | none (internal) | not met | owner |
| `CRYPTO_ROTATION_JOB_ENABLED` | off | Background DEK rewrap | KMS vendor chosen and adapter written | none | not met | owner |
| `RESIDENCY_ENFORCEMENT` | `record_only` | Enforcement of region on routes | Second cell exists and storage/queue call sites use the router; wording reviewed | none | not met | owner, lawyer |
| `SANDBOX_WORKER_ENABLED` | false | Starts the sandbox runner process | G4 | G4 | not met | operator |

Non-flag opt-ins that are off until an org owner acts: SSO config and enforcement, MFA rule, custom roles, support-access grants, GitHub write opt-in, Mode B opt-in, live opt-in, AI org opt-in.

---

## 4. Legal and third-party blockers

| Item | Why | Needed from |
|---|---|---|
| k6 licence (AGPL-3.0) | Allowed only as an unmodified upstream image run as a separate process with our script; any patch or linking changes the analysis. docs/12 makes sign-off a Phase 5 acceptance item | Lawyer |
| ZAP (Apache-2.0, to verify on pin), Lighthouse and Playwright (Apache-2.0), axe-core (MPL-2.0, file-level copyleft, used unmodified), Chromium and base images | None of these licences was verified here; keep a third-party notice list and SBOM | Lawyer |
| ZAP output marketing | Passive baseline only; must never be called a penetration test | Owner |
| Stripe | Becomes a sub-processor: DPA, privacy policy, sub-processor list. Hosted Checkout and Portal only (keeps card data out of scope). Tax, currency (USD assumed), proration, refunds, dunning, auto-renewal wording are undecided | Owner, lawyer |
| LLM vendors | DPA, zero-data-retention terms and covered model list per vendor; `zdrEligible: true` only where the contract exists; quarterly re-verification of `termsVerifiedAt` (docs/08 section 8). Gemini/Vertex deliberately absent | Owner, lawyer |
| Standard-tier text (`STANDARD_TERMS_TEXT`, version `2026-12-v1`) | Customer-facing promise about what leaves the platform; changing it needs a version bump | Lawyer |
| Debug retention (up to 7 days of redacted customer text) | Privacy policy and sub-processor implications | Lawyer |
| Privacy wording (module 18, `LEGAL_REVIEW_WORDING`, privacy page banner) | Product must never claim GDPR/CCPA or any law compliance | Lawyer |
| SOC 2 wording | No page or document may say compliant, certified or attested. TSC criteria numbers in the catalogue are from memory; the auditor owns the mapping | Auditor, owner |
| Mode B terms and risk acknowledgement | Terms must state Mode B executes customer code and outputs are customer-attested; registry access on the customer's behalf | Lawyer |
| G5 ownership attestation (`G5_ACK_TEXT`), hosting-provider notice, unauthorised-access exposure | Live traffic to third-party-reachable systems | Lawyer |
| GitHub write ack (`WRITE_ACK_TEXT`), approver name in the customer's repo history, responsibility for AI patches | Terms question | Lawyer |
| Support-access consent wording (`SUPPORT_SCOPE_INFO`), status page posting rule, incident notification duties, methodology page limitations | Public or customer-facing promises | Lawyer, owner |
| SSO: employee personal data from the IdP, JIT accounts for people who have not accepted terms (no acceptance screen exists), lock-out recovery needs a logged support action | Privacy notice, DPA data flow | Lawyer, owner |
| Webhooks and email notifications | Ids and counts go to customer URLs; email carries personal data; email provider and address verification undecided | Owner, lawyer |
| Data residency and shredding | Do not promise region residency while `record_only`; shredding does not remove data from older backups on a shared KEK; deletion text must state backup retention | Lawyer |
| Monitoring | Repeated scans of the customer's own uploaded code need authorisation wording | Lawyer |

---

## 5. Test plan for the merge-and-test stage (NOT EXECUTED)

Nothing below was run by any builder or by this planner. Order matters; stop at the first red step.

1. Baseline on clean main: Phase 1 and 2 suites (85, 201), `check-no-inline-styles`, `check-no-mock-data`.
2. After shared merge: install (pins on first install: tar, tree-sitter, Stripe, jose evaluation), `tsc` for `@audit/shared`, then whole workspace. Expect barrel clashes beyond the ones I found (C1) and the many `TODO(pin ...)` casts. Shared pure tests (`rbac-rules`, `sso-policy`, `checks`, `plan`).
3. Database: apply 0001-0034 from scratch as `audit_migrator`; the contiguity check; apply a second time (must change nothing); RLS isolation matrix for all new tables; the append-only and trigger behaviours listed by 4a, 4b, 4c, 5a, 5b, 6a, 7a, 7b, 7c, 7d (these DB tests are mostly NOT WRITTEN; see section 6); `audit_app` cannot read `sso_login_states` and cannot update or delete append-only tables; the 0031 seed breakage fixed.
4. API jest, per area in dependency order, each area alone then together: `llm` (flag-off, tier policy, redaction, config) -> `ai` (gates, immutability, validator, prompt safety) -> `t2` -> `sandbox` (gate service, checks) -> `remediation` (state machine, fix templates load, unified diff, validation) -> `github-write` (guards, delivery, webhook, opt-in) -> `live-targets` (ip-policy, validator, pinned connect, guard, kill switch) -> `live-results` -> `advisory`, `readiness` (property test: never "ready" when a mandatory check is failed or not assessed) -> `reports-pdf` (forbidden words) -> `sso`, `rbac` (+ `migration-0031.spec`) -> `crypto-keys`, `residency` -> `billing`, `notifications`, `monitoring` -> `compliance`, `support-access`.
6. Worker vitest: audit-worker `ai` (redaction, injection screen, output parser, the 63-case corpus: first-run adjustments are expected per 3b), `runners/t2`, `runners/breadth`, `runners/live`, `runners/advisory`, `jobs/verify-fix`; then `@audit/sandbox-runner` (config fail-closed, docker args hardening, run plan), `@audit/live-runner` (parsers, crawl policy, load planner), `tools/ai-metrics`.
7. Semgrep: `semgrep --validate` and `--test` per rule folder (`auth errors reliability ai-security test-audit breadth/java breadth/go`). Expect rule fixes (3d lists risk spots; 6b says none of 17 rules was parsed). A failing rule is fixed or dropped, never loosened. Then re-run the existing `rules/semgrep` and `api-routes` tests unchanged. Then a module 01 run on a fixture to confirm no `t2-*` or breadth finding lands under 01 (C16).
8. Web: `tsc`, vitest, `check-no-inline-styles`, `check-no-mock-data`, `next build`. Only for pages that passed adapter work (C8 to C11). Verify the root-layout nonce makes `/status` and `/methodology` dynamic (7d).
9. Gate-off matrix (the most important run): boot with every flag unset and confirm each of these answers or does nothing: AI routes 503 `ai_disabled` (3a) or 409 (3c explain); no AI worker; no model call; Mode B `POST sandbox/runs` refused and runner will not start; PR delivery 403 `feature_disabled`; live target create/verify 503 `live_scan_disabled`, runners `not_assessed`; billing provider routes 404; monitoring claims nothing. Then boot with each flag on but prerequisites missing and confirm it still refuses (Mode B without G4 ref; remediation write without opt-in; live scan without verified target). Prompt-injection: a hostile file in a fixture repo has zero effect on severity, status or any check outcome.
10. Regression: Phase 1 and 2 e2e smoke scripts and the dogfood audit with new modules registered; the 5 outcome states stay distinct; no "secure" wording anywhere (grep the staged web and PDF strings).
11. Outside the repo, owner-driven, not automatable here: sandbox escape suite in a lab on the dedicated host; live tool image builds and first real output comparison with the hand-written fixtures; LLM vendor conformance with real keys; Stripe test mode and webhook replay; IdP interop (including an IdP that omits `email_verified`); GitHub write on a test repo; external pen-test.

---

## 6. What is stubbed, and what could not be verified by reading

### 6.1 Stubbed or deliberately inert
- Network and providers: LLM `HttpClient` refuses every call (`not_wired`); Anthropic and OpenAI-compatible adapters are written from documentation and untested against the real APIs; BYOK key resolver returns null (fails closed); self-hosted endpoint is operator config only and per-org endpoints are not used by the gateway.
- KMS: only the `KmsClient` port and a local-dev provider exist; no cloud adapter. Local dev KEK is refused in production.
- Stripe: provider and event mapper written from memory of the API; API version unpinned; no real call. Email delivery adapter sends nothing (recorded `skipped / not_configured`).
- GitHub write client: endpoint behaviour (tree `sha: null` deletes, 422 on existing ref, token narrowing) unverified; branch crash-window recovery is manual.
- Sandbox: runtime options (gVisor, Firecracker) unverified; seccomp profile, AppArmor profile, registry-proxy `sub_filter`, `--log-driver none` with attached stdout are all unverified; no run reaper (C31).
- Live: tool flags and report field names for Lighthouse, ZAP, Playwright/axe, k6 are from documented shapes, not real output; fixtures are hand-written; version pins are placeholders; the per-run egress rule (pinned IP only) is not built; ZAP has no per-request cap inside it; live token minting is a placeholder (C26).
- Code context for AI: tree-sitter is loaded optionally; grammar file names and node type names unverified; call-graph slices not indexed (`callers_callees_not_indexed`).
- OIDC: custom JWT verification (`sso/jwt-verify.ts`) is hand-written; `jose` evaluation pending.
- PDF: hand-written writer; Helvetica width table from memory (affects wrapping only).
- Compliance catalogue: TSC criteria numbers from memory; OWASP LLM Top 10 and CWE-1427 labels in rule metadata unverified.
- Module 14 AI extras and T2 AI assist: ports exist but nothing injects a real helper; both stay off.
- Web: no mock data by design; four web libraries guess endpoints (C8 to C11).

### 6.2 Missing pieces that block a feature (not merely unverified)
- (done in staging) 4c patch source adapter and state sink (C5): `apps/api/src/github-write/remediation-patch-source.ts`, registered in GithubWriteModule.
- Web adapters for Fix Center, live pages, advisory pages, enterprise pages (C8 to C11).
- 3e org opt-in control (C12).
- (done in staging) Breadth findings poster for 02/11/19 (C17): wire `withBreadth` in runners/index.ts.
- Module 12 execute-check writer (C32).
- Unowned pages (C33).
- 3c worker job test (`ai-triage.test.ts`): stop on budget, `ai_disabled` -> `disabled`, re-plan once when `totalOpen` is 0.
- DB integration tests listed as "not written (needs Postgres)" by 4a, 4c, 7a, 7b, 7c, 7d; fixture ground truth for T2 (`GROUND-TRUTH-T2.md`; who edits `fixtures/*/ground-truth.json`).
- Accuracy and AI measurement: the Phase 3 acceptance numbers (FP reduction, repeatability, cost per audit) have no measured values; `tools/ai-metrics` is unrun and needs a gateway cache bypass switch for measurement (3c).
- Retention: the 0015 sweep does not cover `notification_*`, `usage_events`, `live_*` results, `sandbox_runs`, AI rows or support history; `llm_debug_purge()` needs a scheduler.

### 6.3 Not verifiable by reading
TypeScript type correctness and DI wiring; SQL syntax, trigger and policy behaviour, SECURITY DEFINER ownership under the real role setup; whether jest and vitest globs pick up the new specs; Semgrep rule validity; Docker and container hardening flags; real vendor, GitHub, Stripe, IdP behaviour; cycle freedom of the new module graph; body-size limits of the existing module-result endpoint (3d, TODO verify); `FindingsIngestRequestSchema` field limits and any module-id/scanner allow-list that must learn `02, 11, 19, 20, 12, 14` and scanners `audit-t2-static` (3d open question, unanswered); whether findings ingest is additive across two scanner batches for one module (3d open question 1).

### 6.4 Owner decisions still open (collected from the notes)
Hosting for sandbox hosts; independent tester and date; separate write GitHub App; KMS vendor and shared vs per-tenant KEK; plan names, prices, caps; email provider; regions offered; whether `FEATURE_SSO_ENABLED` platform kill switch is wanted; break-glass code for SSO lock-out; two-owner acknowledgement for G4; role for on-demand AI explain (any member today, 30 per hour); reuse of `WORKER_TOKEN_SECRET` for the prompt seed; staff identity beyond a token label; where the status page is hosted (it should survive an app outage) and who may post; accuracy report URL; branded vs plain PDF; whether org policy creation is owner-only.
