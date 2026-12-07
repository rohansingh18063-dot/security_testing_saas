# @audit/api

NestJS 10 control-plane API (CommonJS output, global prefix `/v1`).

**Nothing has been run yet.** Sprint 1 code was written without installing, building or testing.

## How it will run (later)

1. `pnpm install` at the repo root, then build `@audit/shared`.
2. Start Postgres 16 and apply migrations: `pnpm --filter @audit/api migrate` (uses `DATABASE_MIGRATION_URL`, role `audit_migrator`).
3. `pnpm --filter @audit/api dev` (or `build` then `start`). Listens on `API_PORT` (default 4000). Swagger at `/docs` outside production.

The app connects as `audit_app` (no superuser, no BYPASSRLS). Tenant isolation is row-level security; each request transaction sets `app.current_org_id` and `app.current_user_id`.

## Environment variables

Validated with zod at boot (`src/config/env.schema.ts`); startup aborts on any problem. Names only are reported, never values.

| Variable | Notes |
|---|---|
| `NODE_ENV` | development / test / production |
| `API_PORT`, `WEB_PORT` | default 4000 / 3000 |
| `DATABASE_URL` | app role `audit_app` |
| `DATABASE_MIGRATION_URL` | optional for the API; used by `db/migrate.ts` (`audit_migrator`) |
| `REDIS_URL`, `S3_*` | as in `.env.example` |
| `SESSION_SECRET` | min 32 chars |
| `WEB_ORIGIN` | the one CORS origin, default `http://localhost:3000` |
| `COOKIE_SECURE` | `true` / `false` (unset: Secure on in production, off otherwise) |
| `SESSION_TTL_DAYS` | default 7 |
| `TRUST_PROXY` | `false` (default), `true`, or hop count behind a proxy |
| `INGEST_JOB_SECRET` | required, min 32 chars, no default; HMAC key for ingest job tokens (shared with the ingest worker) |
| `API_INTERNAL_URL` | optional; URL the ingest worker uses to call the API (default `http://localhost:4000`) |
| `WORKER_TOKEN_SECRET` | required, min 32 chars, no default; HMAC key for detect/audit worker tokens (use a different value from `INGEST_JOB_SECRET`) |
| `AUDIT_MODULE_TIMEOUT_SECONDS` | default 900; per-module limit passed to the worker |
| `AUDIT_TIMEOUT_SECONDS` | default 3600; whole-audit deadline |
| `HEARTBEAT_TIMEOUT_SECONDS` | default 60; a running module silent this long is stale |
| `S3_*`, `REDIS_URL` | required (S3 endpoint, keys, three bucket names; Redis for the BullMQ `ingest` queue, the `deletion` queue and the login throttle) |
| `REPORT_URL_SECRET` | required, min 32 chars, no default; HMAC key for report download links; must differ from `SESSION_SECRET`, `INGEST_JOB_SECRET` and `WORKER_TOKEN_SECRET` |
| `MFA_ENCRYPTION_KEY` | base64 of exactly 32 bytes (`openssl rand -base64 32`); required when `NODE_ENV=production`, validated whenever set. Unset in dev/test: MFA enrolment and MFA logins fail loudly, never bypass. Rotating it forces users to re-enrol |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_STATE_SECRET` | Phase 2. OPTIONAL AS A GROUP: all unset = the API boots and every GitHub endpoint answers `503 github_not_configured`; some set = boot aborts (names only in the message). The two secrets: min 32 chars, different from each other and from `SESSION_SECRET`, `INGEST_JOB_SECRET`, `WORKER_TOKEN_SECRET`, `REPORT_URL_SECRET`. The key may be one line with literal backslash-n |
| `GITHUB_API_BASE` | optional, default `https://api.github.com`; https only (`http://localhost` only when `NODE_ENV=test`), a public DNS host name otherwise |

Worker-side only (not validated by the API): `SCANNER_IMAGE_SEMGREP`, `RULES_DIR`, `SCANNER_IMAGE_TRIVY`, `TRIVY_CACHE_DIR`, `SCANNER_IMAGE_GITLEAKS`.

## Sprints 6-12 (written, not run)

Wired in `app.module.ts`: `FinishHooksModule` (global), `MfaModule`, `FindingsEngineModule`, `OverviewModule`, `AuditCompareModule`, `ReportsModule`, `OrgSettingsModule`, `SecurityModulesModule`. Migrations 0010 (findings), 0011 (check results, scores), 0012 (reports, retention), 0013 (MFA), 0014 (session idle) must be applied.

- Finish hooks: `AuditInternalService` calls `AuditFinishHooksRegistry.runAll` inside the finish transaction after the final status is written (promotion order 10, checks + scores order 20; each hook in its own SAVEPOINT).
- Findings (session): `GET /findings`, `GET /findings/export.csv`, `GET /findings/:id`, `POST /findings/:id/actions/:action`, `POST /findings/bulk-acknowledge`.
- Coverage: `GET /overview`, `/audits/:id/coverage`, `/audits/:id/scores`, `/projects/:id/overview`; `GET /audit-compare?base=&head=`.
- Security pages: `GET /security/appsec`, `GET /security/infrastructure`.
- Reports: `POST /reports`, `GET /reports`, `/reports/:id/preview|link|download?token=`.
- Settings: `GET|PUT /org/policy`, `GET /org/members`, `GET /audit-log`, `GET /audit-log/export.csv`, `POST /projects/:id/delete-source`.
- MFA: `/auth/mfa/status|enroll/start|enroll/verify|login|recovery/regenerate|disable`. `POST /auth/login` returns `{status:'ok',...}` or `{status:'mfa_required', challenge}` (no cookie).
- Internal (worker token, scope `delete`): `GET /internal/deletions/:id/spec`, `POST /internal/deletions/:id/result`. Block `/v1/internal/*` at the proxy.
- Sessions idle for more than 30 minutes are rejected (migration 0014). The login throttle is Redis-backed and fails open when Redis is down.

## Endpoints (Sprint 1)

All under `/v1`. Non-GET requests need the `x-csrf-token` header matching the `audit_csrf` cookie.

- `GET /health`
- `GET /auth/csrf` issues the CSRF cookie
- `POST /auth/signup` `{email, password, orgName}`
- `POST /auth/login` `{email, password}`
- `POST /auth/logout`
- `GET /me` returns `{user, org, role}`
- `GET /org` returns org with members

Sprint 2 (projects and ZIP upload):

- `POST /projects` `{name, description?}` returns a project
- `GET /projects`, `GET /projects/:id`
- `POST /projects/:id/uploads` multipart field `file`, streamed to S3; must start with `PK\x03\x04` (else 400 `not_a_zip`); returns 202 with the upload
- `GET /projects/:id/uploads`, `GET /uploads/:id`
- `POST /internal/ingest/result` header `x-ingest-token` (signed job token), no session or CSRF; called by the ingest worker; returns 204 and is idempotent

Sprint 3 (audit engine). Session-authenticated, CSRF on non-GET:

- `POST /audits/plan` `{projectId, snapshotId?, profile, modules?}` returns the audit plan (409 `no_snapshot` if the project has no snapshot)
- `POST /audits` same body; the server recomputes the plan (a client plan is never trusted); returns 201 with the audit, status `queued`
- `GET /audits?projectId=`, `GET /audits/:id`
- `POST /audits/:id/cancel` idempotent
- `GET /audits/:id/events` Server-Sent Events (`text/event-stream`). Replays stored events after `Last-Event-ID` (or `?after=<seq>`), then streams live; 15 s comment heartbeat; closes after a terminal event. Frames: `id: <seq>`, `event: <type>`, `data: <json>`.
- `GET /projects/:id/detection` returns the stack detection of the latest snapshot (or null)

Internal, header `x-worker-token` (signed, scoped `detect` or `audit`), no session or CSRF. These must not be reachable from the internet; block `/v1/internal/*` at the proxy or network:

- `POST /internal/detect/result` stores snapshot detection; idempotent
- `GET /internal/audits/:id/run-spec` marks the audit running and returns the run spec
- `POST /internal/audits/:id/modules/:moduleId/status` module status update; returns `{cancelRequested}`
- `POST /internal/audits/:id/heartbeat` returns `{cancelRequested}`
- `POST /internal/audits/:id/finish` computes the final audit status

Sprint 4 (Secrets module). Session-authenticated:

- `GET /audits/:id/findings?moduleId=` findings of an audit (404 if not visible); secret evidence is only ever the fixed mask
- `GET /security/secrets?projectId=` per project, the latest finished audit's Secrets checks and findings. `secrets_in_git_history` is always `not_assessed` (`no_git_history_in_upload`): ZIP uploads exclude `.git/`

Internal (worker token, scope `audit`, same network rule as above):

- `POST /internal/audits/:id/findings` ingest scanner findings for a running module; idempotent (`{inserted}`); 5 MB JSON limit for this route only (set in `main.ts`, global limit stays 1 MB); module 06 evidence must be the fixed mask or the request is rejected with 400 `unmasked_evidence`

Sprint 5 (Dependencies and SBOM, module 05). Session-authenticated:

- `GET /security/dependencies?projectId=` per project, the latest finished audit's dependency checks, vulnerabilities, upgrade plan, licence summary and the vulnerability database freshness. A manifest without a lockfile is `not_assessed` (`no_lockfile`); "no known vulnerabilities" only ever means "in the assessed packages, with the database of <date>"
- `GET /audits/:id/dependencies?limit=&offset=&q=` package inventory (limit max 200, `q` filters on name; 404 if not visible)
- `GET /audits/:id/sbom` downloads the CycloneDX SBOM as an attachment (`application/vnd.cyclonedx+json`, `Cache-Control: private, no-store`). The storage key comes from the database, never from the request; 404 when no SBOM was stored

Internal (worker token, scope `audit`):

- `POST /internal/audits/:id/dependencies` ingest the package inventory and scan context for a running module 05; 15 MB JSON limit for this route only (set in `main.ts`)
- `POST /internal/audits/:id/artifacts` register the SBOM object the worker already uploaded; the key must equal `tenants/<orgId>/audits/<auditId>/sbom.cdx.json` or the request is rejected with 400 `bad_object_key`

The vulnerability database is downloaded by `scripts/trivy-update-db.*` (network-enabled, separate from scans) into `TRIVY_CACHE_DIR`; the scan container has no network. A missing database is an error, not a clean result.

Modules without a scanner are recorded as `not_assessed` (reason `module_not_implemented`), never as passed. Modules 06 and 05 are implemented.

Errors always look like `{ "error": { "code", "message", "request_id" } }`. Validation errors are 400; 5xx bodies are generic and never include stack traces.

## Notes

- `tsconfig.json` does not extend the base config (NodeNext vs CommonJS); strictness flags are copied.
- `src/common/http-exception.filter.ts` is the global filter; `all-exceptions.filter.ts` is a compatibility alias.

## Phase 2 additions (wired, not yet run)

Modules added to `app.module.ts`: `GithubModule` (after `ProjectsModule`), `ArchitectureModule`, `ApiInventoryModule`, `SarifModule`, then `SuppressionsModule` (must stay after `FinishHooksModule` and `FindingsEngineModule`: it registers the `apply-suppressions` finish hook, order 15). Migrations 0016 to 0020 must be applied (0020 = global unique `github_installations.installation_id`, see `db/README-0020.md`).

- GitHub (session, owner for install/unlink): `GET /github/install-url|callback|installations|repos`, `GET /github/repos/:repoId/branches|commits`, `DELETE /github/installations/:id`, `POST /projects/from-github`, `POST /projects/:id/sync`, `PATCH /projects/:id/auto-sync`. Public: `POST /webhooks/github` (HMAC only, raw body parser in `main.ts`). Worker (token scope `github`, bound to a project): `POST /internal/github/clone-token`, `POST /internal/github/ingest-result`. An installation already linked by another org is refused (`?github=error&reason=conflict`).
- Worker token scope `github` carries a `projectId`; `QueueService.enqueueGithubIngest` signs one (job id = project + commit + 5 minute bucket).
- Architecture / quality: `GET /audits/:id/architecture|quality`, `POST /internal/audits/:id/architecture|quality` (10 MB). API inventory / DB schema: `GET /security/api-inventory|database`, `POST /internal/audits/:id/api-inventory|db-schema` (20 MB).
- Suppressions and standards: `GET|POST /suppressions`, `DELETE /suppressions/:id`, `GET|POST /findings-baseline`, `GET /security/standards`, `GET /projects/:id/snapshot-diff`. SARIF: `GET /audits/:id/sarif`.
- Snapshot manifests: ZIP and GitHub ingest write a `snapshot_manifests` row and the object `tenants/<org>/snapshots/<snapshotUuid>.files.json` (bucket `workspaces`) inside the ingest transaction; a failure there never fails the ingest.
- Internal ingest result routes (`/v1/internal/ingest/result`, `/v1/internal/github/ingest-result`) take a 15 MB JSON body (they carry the per-file manifest). Keep `/v1/internal/*` blocked at the proxy; allow `/v1/webhooks/github`.
- `secrets_in_git_history` is `passed`/`failed` only when the audited snapshot has a history bundle and the worker reported a finished history scan; history findings (`rule_id` `hist-*`) do not count toward `secrets_in_files`.

## Phase 3-7 additions (merged from `phase37/`, see `docs/test-run/phase37-wire-api-core.md`)

Migrations 0021 to 0034 (contiguous; 0023 is a reserved no-op that keeps CI's numbering check green) must be applied. Modules registered in `app.module.ts` in this order: `LlmModule.register()` (global), `AiModule`, `T2Module`, `SandboxModule`, `RemediationModule`, `GithubWriteModule`, `LiveTargetsModule`, `LiveResultsModule`, `AdvisoryModule`, `ReadinessModule`, `ReportsPdfModule`, `SsoModule`, `RbacModule`, `SsoAdminModule`, `CryptoKeysModule.register({})` (global), `ResidencyModule`, `BillingModule`, `NotificationsModule`, `MonitoringModule`, `ComplianceModule`, `SupportAccessModule`.

**Everything risky is OFF by default and the API boots with none of the new variables set.** Only the exact string `true` turns a flag on; `yes`, `True`, `1` fail boot. A feature that is off answers 503 with a fixed code (`ai_disabled`, `live_scan_disabled`, `verification_unavailable`, ...; the global filter passes only the codes in its `SAFE_503` table and flattens every other 5xx to `internal_error`), 404 (billing provider routes) or a DTO that says it is off.

| Variable | Default | Notes |
|---|---|---|
| `FEATURE_AI_ENABLED` | `false` | Gate G3. `LLM_CONFIG_JSON` is then required (boot fails without it). Still needs a per-org opt-in |
| `FEATURE_MODE_B_ENABLED`, `SANDBOX_G4_REPORT_REF` | `false`, unset | Gate G4 (customer code execution). Never on by default |
| `FEATURE_REMEDIATION_WRITE_ENABLED` | `false` | GitHub PR delivery; also needs org opt-in and a live permission check |
| `FEATURE_LIVE_SCAN_ENABLED`, `LIVE_SCAN_GLOBAL_KILL`, `LIVE_OPERATOR_TOKEN`, `LIVE_DNS_SERVERS` | `false`, unset | Gate G5. The kill switch has fail-closed polarity (anything except empty or `false` stops all live scans). Operator token min 32 chars and distinct from the other secrets |
| `FEATURE_BILLING_ENABLED`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `APP_BASE_URL` | `false`, unset | Stripe is "not configured" unless all of the last three are set |
| `MONITORING_ENABLED`, `CRYPTO_ROTATION_JOB_ENABLED` | `false` | Scheduler / DEK re-wrap job |
| `SSO_ENCRYPTION_KEY`, `API_PUBLIC_URL` | unset | base64 of 32 bytes (distinct from `MFA_ENCRYPTION_KEY` in production); needed before an org saves SSO config |
| `KEY_PROVIDER`, `LOCAL_KEK_KEYS`, `LOCAL_KEK_CURRENT`, `KMS_KEY_ID`, `KMS_KEY_MODE`, `CRYPTO_*` | dev: `local-dev` + public FAKE key | Production refuses `local-dev` |
| `DEPLOYMENT_REGION`, `DATA_REGIONS_ENABLED`, `DEFAULT_DATA_REGION`, `RESIDENCY_ENFORCEMENT`, `REGION_STORAGE_BUCKETS`, `RESIDENCY_QUEUE_MODE` | dev: region `dev`, `record_only` | `DEPLOYMENT_REGION` is required when `NODE_ENV=production` |
| `NOTIFY_SECRET_KEY`, `NOTIFICATIONS_DISPATCHER_ENABLED` | unset, `true` | Without the key webhook destinations cannot be created |
| `STAFF_API_TOKENS` | empty | `label:sha256hex:roles`; empty = every `/staff/*` route refuses |
| `LLM_SELF_HOSTED_ALLOWLIST`, `LLM_SELF_HOSTED_ALLOW_HTTP`, `FIX_TEMPLATES_DIR`, `SANDBOX_REGISTRY_PROXY_URL` | empty / off / `<cwd>/rules/fix-templates` | Operator settings |

Worker tokens: one list, `WORKER_SCOPES` in `worker-auth/worker-token.ts` (`detect, audit, delete, github, ai, sandbox, remediation, live`). Required binding: `github` projectId, `ai` auditId, `sandbox` sandboxRunId, `remediation` snapshotId; `live` is org-bound only. Block `/v1/internal/*` and `/v1/staff/*` at the proxy; only `/v1/webhooks/github` and `/v1/webhooks/billing` are public inbound (both take raw bodies, set in `main.ts` before the JSON parser; `/v1/internal/audits/:id/advisory` takes 6 MB).

Queues: `ai-triage`, `sandbox-run` and `monitoring-rescan` have lazy producers inside their own modules; `QueueService` gained `remediation-verify` (`enqueueVerifyFix`, consumed by audit-worker). There is no `live-scan` queue. `RemediationModule` keeps its default bindings (Mode B denied, verification 503) until gate G4 is met. Approving and verifying a patch is owner-only in practice: the live role set is `owner | member`, no `admin` role exists.

New dependency: `tar` 7.5.24 (exact pin, already resolved in the lockfile for the workers).
