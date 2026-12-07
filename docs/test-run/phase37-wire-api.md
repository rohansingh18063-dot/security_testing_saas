# Phase 3-7 wiring, step wire-api: cross-module wiring in apps/api/src

Nothing was installed, compiled or run. Checks were done by reading and by two read-only node scripts (relative import resolution, named-import vs export check, a heuristic Nest DI walk over the new modules). All relative imports and all named imports inside the 20 new module folders resolve; the DI walk found no missing provider (only false positives: dynamic global LlmModule exports, abstract LiveTargetGuard, factory-built NodeDnsPort).

## Edited or created files (apps/api/src)
- auth/login-gate.ts (new): `LOGIN_GATE` token + `LoginGate` interface (7a hub edit 1, no AuthModule -> SsoModule cycle).
- sso/login-gate.module.ts (new): `@Global() LoginGateModule` providing LOGIN_GATE = MfaEnforcementService. MUST be imported once in AppModule (w2). Without it AuthService treats the gate as absent (Optional), i.e. SSO-only / MFA-required are not enforced at password login.
- auth/auth.service.ts: login() calls `loginGate.afterPasswordVerified` after the password check and reset, before the MFA challenge; `LoginResult` gains `mfa_enrolment_required`. 4th ctor param is `@Optional()` so Phase 1 specs still construct the service.
- auth/auth.controller.ts: login branch for `mfa_enrolment_required` (no cookie, no-store).
- live-results/live-results.controller.ts: PUT audits/:auditId/target now `@UseGuards(RolesGuard, LiveScanEnabledGuard)` + `@Roles('owner')` (live role model is owner|member only, no admin). TODO removed.
- remediation/verify-fix-queue.service.ts (new): BullMQ producer for queue `remediation-verify` (own lazy Redis, token scope `remediation` bound to snapshotId, attempts 1, failure -> 503 verification_unavailable).
- remediation/remediation.module.ts: imports SandboxModule; `MODE_B_GATE` = factory over `SandboxGateService.isAllowed` (fails closed); `VERIFY_FIX_QUEUE` = VerifyFixQueueService (plan C7). DENY_MODE_B / UNBOUND_QUEUE remain in remediation.config.ts for tests.
- remediation/remediation.controller.ts: `POST patches/ai` gets `@UseGuards(AiEnabledGuard)` (llm one) -> 503 ai_disabled; service keeps its 403 check.
- github/webhook.service.ts: `@Optional() GithubWriteWebhookService`, `case 'pull_request'` dispatch (4c). github/github.module.ts imports GithubWriteModule (which already provides APPROVED_PATCH_SOURCE / REMEDIATION_STATE_SINK / SNAPSHOT_FILE_SOURCE, so no extra 4b wiring needed).
- audits/audits.module.ts: imports BillingModule, exports AuditsService (monitoring). audits/audits.service.ts: `@Optional() PlanService`, `assertAuditRunAllowed` right after computePlan inside create() (no-op while billing off); `loadPolicy` now computes `hasVerifiedLiveTarget` from live_org_settings + live_targets (flag on, opted in, no org kill, verified and unexpired target) instead of the hard-coded false, otherwise live modules 07/08/15 could never be planned. No BillingModule <-> AuditsModule cycle (Billing imports neither).
- overview/check-results.service.ts (3d REQUIRED): `deriveModuleChecks` early-returns `deriveT2Checks` for T2_MODULE_IDS; `deriveAndStore` loads `loadT2RuleCounts`; `ModuleFacts.t2RuleCounts`. The mapper <-> service import cycle is function-level only (safe).
- reports/report-manifest.ts (new): the single `buildManifestFromGathered`. reports/reports.service.ts and reports-pdf/reports-pdf.service.ts both delegate (copy deleted, plan C24). reports.service list() and loadRow() add `format <> 'pdf'` so the generic download answers 404 for PDFs.
- db/db.service.ts: comment on withoutTenant widened (definer functions of Phase 3-7).
- llm/llm-metering.service.ts: `@Optional() UsageService`; after a non-cached outcome 'ok' call with cost > 0, records meter `llm_cost_micros` keyed by the llm_calls row id inside the same tenant tx, behind its own SAVEPOINT so a meter failure cannot abort the budget row. llm/llm.module.ts imports BillingModule (UsageService) and provides the new LlmDebugPurgeService.
- llm/llm-debug-purge.service.ts (new): hourly `SELECT llm_debug_purge()` (migration 0021 requirement), not scheduled under NODE_ENV=test, runs even when the AI flag is off.
- llm/ai-settings.service.ts: `@Optional() ByokSecretsService`; a changed `byokKeyRef` is only saved if an active key with that ref exists (7b item).
- crypto-keys/byok-key-resolver.ts (new): `ByokKeyResolver` (operatorKey -> EnvApiKeyResolver, byokKey -> ByokSecretsService). To use: `LlmModule.register({ keyResolver: ByokKeyResolver })` in AppModule, only when AI is to be enabled.
- residency/residency.module.ts: now `@Global()` (its own doc said so, the decorator was missing). ingest/ingest.service.ts and github/github-internal.service.ts: `@Optional() ResidencyService`; after commit of a new snapshot, `lockRegion(orgId)` (idempotent, never fatal, ids only in the log) (7b first-data hook).

## Checked and left as built
- Finish hook order: findings-promotion 10, apply-suppressions 15, advisory-checks 19, checks-and-scores 20, readiness-verdict 25, ai-triage 30, source-retention-zero 30 (name order puts ai-triage first), billing-usage 40, notifications 50. All new hooks register in onModuleInit. ai-triage is inert while FEATURE_AI_ENABLED is off (writes only a 'skipped/feature_disabled' ai_triage_runs row, enqueues nothing, no Redis connect); I did NOT make it skip registration, so the UI can still state why.
- Readiness reads real check_results (+ advisory_check_results.evidence_count); a mandatory check without a row is evaluated as not_assessed by the engine (I5/I1), so the hook order 19 < 20 < 25 is the only dependency.
- Internal controllers: all carry `@SkipCsrf`, `WorkerTokenGuard` and a `@WorkerScope` (ai, sandbox, remediation, live, audit for advisory). `'sandbox' as never` / `'remediation' as never` casts are already gone in the copied files. Sandbox and advisory check the token binding (sandboxRunId, auditId); remediation checks snapshotId; live-results is org-bound by design (5b, C25/C26).
- Feature guards: AiEnabledGuard on llm settings + internal, ai internal, ai explain, BYOK/endpoint routes, remediation patches/ai; SandboxGateGuard on POST sandbox/runs; LiveScanEnabledGuard on opt-in, create, verify, set-target; BillingEnabledGuard on checkout, portal, invoices, webhook; GithubConfiguredGuard + service-level flag (403 feature_disabled) on github-write; staff routes use StaffTokenGuard.
- Route-path collision scan over the new controllers against live ones: none.
- `withoutTenant` use in new code is limited to definer functions and the global compliance tables.

## Needs w2 / AppModule (not mine)
1. Import `LoginGateModule` (REQUIRED, see above), `SsoModule`, `RbacModule`, `SsoAdminModule`, `CryptoKeysModule.register(...)`, `ResidencyModule`, `LlmModule.register(...)`, then the rest in plan order. `GithubWriteModule` is now reachable through GithubModule; importing it again in AppModule is harmless.
2. Exception filter must pass through the 503 codes `ai_disabled`, `live_scan_disabled`, `verification_unavailable`, `github_not_configured`.
3. `trust proxy`, raw body for `/v1/webhooks/billing`, advisory 6 MiB body limit (main.ts).
4. env: `DEPLOYMENT_REGION`, `LOCAL_KEK_KEYS` etc. must exist in .env before the app boots (CryptoKeysModule / ResidencyModule throw at boot).

## Open items (not done, with reason)
- 7a hub edit 3: `packages/shared/src/auth.ts` login response schema still lacks the `mfa_enrolment_required` branch (shared owner). API already returns it.
- 7a hub edit 4: `SessionGuard.assertSessionAllowed` NOT added (needs a decision on which routes stay reachable for a blocked member; `/auth/mfa/*`, `/me`, `/auth/logout`). Consequence: "MFA required, grace expired" is enforced only on PermissionGuard routes.
- 7a hub edit 5: existing `@Roles('owner')` routes not migrated to `@RequirePermission`; custom roles do not restrict them yet (needs owner mapping decision).
- AI wiring ports left unbound (all optional, fail safe): `AI_POLICY_PORT` (hook enqueues, gateway enforces tier on first call), `AI_SNIPPET_SOURCE` (API side; prompts are metadata-only), `ADVISORY_LLM_PORT`, per-org self-hosted endpoints (`LlmEndpointService.resolveForUse` hook does not exist in 3a).
- Retention and deletion: only `llm_debug_purge` scheduled. NOT covered by the 0015 sweep and no staged note provides code: notification_events/deliveries, usage_events, live_* result tables, sandbox_runs, remediation tables, ai annotations (cascade only), support_* history (no cascade from organizations, org delete is refused when it exists), snapshot history-bundle and manifest objects (Phase 2 open item stays open). No org-deletion flow exists in the live API, so `TenantShredService.shredTenant` has no caller; 0031 sole-owner trigger means an org deletion must delete the organisation first.
- Metering: `UsageService.record` has no project id from `llm_calls` (not stored), so the llm_cost_micros meter is org-level only.
- Module 12 execute-mode checks are still display-only (plan C32): `deriveT2Checks` uses T2_MODULE_CHECKS['12'] (three checks), nothing writes tests_executed / tests_pass / coverage_measured into check_results.
- Remediation `POST patches/ai` flag-off status moved 403 -> 503 (recorded in CONTRACT-CHANGES.md); web 4d adapter must treat both.
- Not verified (no compile/run allowed): TS type correctness of my edits, Nest boot of the full graph, jest picking up the new specs.
