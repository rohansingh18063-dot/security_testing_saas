# Integration log: api-core (app.module, env, finish hooks, auth module)

## Changed
- `apps/api/src/app.module.ts`: imported FinishHooksModule (first, global), MfaModule, FindingsEngineModule, OverviewModule, AuditCompareModule, OrgSettingsModule, SecurityModulesModule (ReportsModule already imported). Old empty FindingsModule kept.
- `apps/api/src/config/env.schema.ts`: REPORT_URL_SECRET (min 32, no default, must differ from SESSION/INGEST/WORKER secrets); MFA_ENCRYPTION_KEY (optional, validated as canonical base64 of 32 bytes whenever set, required in production). Schema wrapped in superRefine; `envSchema` export and `Env` type unchanged in use.
- `.env.example`: fake REPORT_URL_SECRET, fake MFA_ENCRYPTION_KEY (32 x 0x01), SCANNER_IMAGE_SEMGREP, RULES_DIR, commented dogfood overrides.
- `apps/api/src/audits/internal/audit-internal.service.ts`: injects AuditFinishHooksRegistry; AuditLock now selects project_id; `writeFinal` calls `runAll(ctx)` after the final status UPDATE and audit event, inside the same transaction (covers normal, timeout and never-started finishes).
- `apps/api/src/audits/internal/audit-internal.service.spec.ts` (outside my list, required so the spec still constructs): stub registry as third constructor arg, project_id in the audit row.
- `apps/api/src/auth/auth.module.ts`: throttleRedisProvider added to providers.
- `apps/api/src/auth/auth.service.ts` (outside my list; g3 note item 2, required for the async throttle to block): `await` on assertAllowed / recordFailure / reset.
- `apps/api/README.md`: env table, Sprint 6-12 endpoints.

## Route conflict review (no change needed)
Static-before-param holds inside FindingsController (`findings/export.csv`, `bulk-acknowledge` before `findings/:id`) and OrgSettingsController. Across controllers: `audits/plan` is POST only (no `POST audits/:id`); `audits/:id/{cancel,events,findings,coverage,scores,dependencies,sbom}` all have distinct literal suffixes; `audit-compare` is a single segment; `security/*` routes are all static; `projects/:id/{overview,uploads,delete-source,detection}` distinct. Import order therefore does not matter.

## Not changed / open
- `apps/api/package.json`, `main.ts`, `.gitignore`, `worker-auth/*`: no note requires a change (no new npm deps; worker-token already has the `delete` scope; body limits unchanged).
- Worker-side env (SCANNER_IMAGE_SEMGREP, RULES_DIR) is not validated by the API; `workers/audit-worker/src/config.ts` is not mine.
- `auth.service.spec.ts` may call throttle methods without await (g3 item 3); not checked or edited.
- `LoginThrottle` Redis connection is never closed on shutdown (no onModuleDestroy); minor.
- Retention sweeper is not scheduled (f4 decision); `source_retention_days = 0` not implemented in the finish path.
- `AuditFinishContext.finalStatus` is passed as the computed AuditStatus; hooks run also when the audit never started (queued -> failed/cancelled).
- MFA attempt limiter is in-memory per process (g1); `db/README.md` lines about auth_get_session being read-only are stale (g3, not owned).
- Nothing was run or type-checked; shared exports were confirmed present in `packages/shared/src/index.ts` by grep only.
- IMPLEMENTED_MODULES (01, 13) and the audit-worker runner registrations are outside this integrator's scope.
