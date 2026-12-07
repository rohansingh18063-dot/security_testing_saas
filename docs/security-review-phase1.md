# Phase 1 internal security review checklist

Purpose: the internal review of ingestion and isolation required by docs/12 Phase 1 acceptance ("Security review of ingestion + isolation completed (internal), external review scheduled"). It also covers the other Phase 1 attack surfaces.

Status: nothing here has been run or signed off. Every item can be answered by reading code. Items marked (runtime) also have a test file named; running it is separate evidence and is tracked in docs/phase1-acceptance.md.

How to use it:
1. For each item read the listed files and apply the pass criterion literally.
2. Record Pass, Fail or N/A, the reviewer, the date and the commit hash in the result column.
3. A Fail on any item marked S1 blocks release (docs/10 section 7: cross-tenant exposure, escape, false "passed/verified", secret leakage). A Fail on others becomes a tracked defect with an owner.
4. Paths are relative to the repo root. Some files belong to modules built in parallel (MFA, reports, retention); if a listed file does not exist at review time, record "Fail: missing", not "Pass".

Result column format: `Pass | Fail | N/A - reviewer - date - commit`. Left empty until reviewed.

## 1. Ingestion hardening (ZIP upload)

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 1.1 | Archive extraction runs only in the ingestion sandbox container, never in the API process | apps/api/src/ingest/ingest.service.ts, workers/ingest-sandbox/src/*, scripts/run-ingest-sandbox.sh, .ps1 | API code contains no unzip/extract library import and no `child_process` use on uploaded bytes; extraction code lives only under workers/ingest-sandbox | S1 | |
| 1.2 | Sandbox container flags: no network, read-only root, dropped capabilities, no-new-privileges, memory/CPU/pids limits, tmpfs for scratch, non-root user | scripts/run-ingest-sandbox.sh, .ps1, workers/ingest-sandbox/Dockerfile, apps/api/src/ingest/ingest.service.ts | Each flag is present in the actual `docker run` argument list used by production code, not only in scripts. Absence of any one is a Fail | S1 | |
| 1.3 | Path traversal, absolute paths, Windows drive paths, `..` and NUL rejected | workers/ingest-sandbox/src/extract.ts, validate.ts, checks.ts | Every entry name is normalised and checked before any write; a failing entry rejects the whole archive with `archive_rejected` | S1 | |
| 1.4 | Symlinks, hardlinks, device files and FIFOs rejected or skipped, never followed | extract.ts, checks.ts | No code path creates or follows a link; special entries produce a rejection reason | S1 | |
| 1.5 | Limits: compressed size, expanded size, ratio, file count, depth, nested archives, per-file size | workers/ingest-sandbox/src/checks.ts, apps/api/src/ingest/ingest.dto.ts, docs/decisions/D-2026-09-ingest-limits.md | Limits are constants or validated env values with a hard default; counting happens during extraction (streaming), not after | S1 | |
| 1.6 | Unicode normalisation and case-collision tricks handled | checks.ts | Names are normalised and compared case-insensitively for duplicates, or the review records why not | S2 | |
| 1.7 | Malware scan (ClamAV) result is required before a snapshot becomes usable; scanner failure is "rejected or error", never "clean" | scripts/run-clamav.sh, .ps1, apps/api/src/ingest/ingest.service.ts, docs/decisions/D-2026-08-ingestion-pipeline.md | Error from the scan leaves the upload unusable; no default-to-clean branch | S1 | |
| 1.8 | Ingest result endpoint accepts only the sandbox job token, and takes org and upload IDs from the signed token, not the body | apps/api/src/ingest/ingest.controller.ts, job-token.ts, job-token.spec.ts | Body fields never select the org; the token secret differs from the worker token secret | S1 | |
| 1.9 | Upload endpoint: size cap enforced while streaming, content type not trusted, object key built by the server | apps/api/src/projects/uploads.service.ts, apps/api/src/storage/artifact-keys.ts | Key is derived from org, project and server-generated IDs only; no client file name in the key | S1 | |
| 1.10 | Corpus coverage (runtime) | tests/ingestion-corpus/corpus.test.ts, coverage.test.ts, README.md | Every docs/10 section 5.2 class has a corpus entry or an honest "not covered" note | S2 | |

## 2. Tenant isolation

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 2.1 | Every table with `org_id` has ENABLE and FORCE RLS, with USING and WITH CHECK on `app.current_org_id` | apps/api/db/migrations/*.sql, tests/tenant-isolation/catalog.test.ts | Grep each `CREATE TABLE` with `org_id`; each has both policy clauses and FORCE. New tables from 0010 onward are included | S1 | |
| 2.2 | Application DB role is not superuser, not BYPASSRLS, owns no tables | 0001_roles_and_extensions.sql, catalog.test.ts | Role attributes in the migration match; catalog test asserts it (runtime) | S1 | |
| 2.3 | Tenant context is set only through DbService helpers, in a transaction, with transaction-local `set_config(..., true)` | apps/api/src/db/db.service.ts, db.service.spec.ts | No other code sets `app.current_org_id`; pooled connections cannot leak context across requests | S1 | |
| 2.4 | `withoutTenant` use is enumerated and justified | grep `withoutTenant` in apps/api/src | Each call site is one of: auth lookup, system function, reconciler, retention sweeper; none is reachable with user-chosen org IDs | S1 | |
| 2.5 | Org ID for every request comes from the session, never from a URL, body or query | grep `orgId` in controllers under apps/api/src | No public controller reads `orgId` from `@Body`, `@Param` or `@Query`; internal routes use the token | S1 | |
| 2.6 | Wrong-org resources return 404, not 403 or 200 | audits.controller.ts, projects.controller.ts, findings.controller.ts, reports.controller.ts, audit-compare.controller.ts | Not-found and not-visible are indistinguishable | S1 | |
| 2.7 | Parent-visibility: child tables that reference other tenant tables have a trigger or composite FK rejecting cross-org parents | migrations 0007 to 0012 | Each FK to another tenant table is covered | S1 | |
| 2.8 | Compare endpoint checks both audits belong to the caller's org and the same project | apps/api/src/audit-compare/audit-compare.service.ts, audit-compare.service.spec.ts | Check happens before any data read | S1 | |
| 2.9 | Append-only tables have no UPDATE or DELETE grant | migrations, catalog.test.ts | Grants match each migration's stated intent (audit_log, audit_events, finding_events, check_results, score_summaries, reports) | S1 | |
| 2.10 | Isolation tests include every tenant table added after Sprint 5 (runtime) | tests/tenant-isolation/matrix.test.ts, findings-catalog.test.ts, coverage-scores.test.ts, reports-retention.test.ts | Number of tables in the tests equals number of tables with `org_id` in migrations | S1 | |
| 2.11 | Object storage keys include the org and are rebuilt server-side; clients never supply a key | apps/api/src/storage/artifact-keys.ts, storage.service.ts, apps/api/src/reports/report-keys.ts | Any key not equal to the recomputed one is rejected (`bad_object_key` style) | S1 | |

## 3. Secret masking layers

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 3.1 | Layer 1, scanner: gitleaks run with redaction | scripts/run-scanner.sh, workers/scanners/gitleaks/*, workers/audit-worker/src/runners/secrets.ts | `--redact` is in the real command line used by the worker | S1 | |
| 3.2 | Layer 2, adapter: raw match text is dropped and replaced by the fixed mask before leaving the worker | workers/scanners/src (gitleaks adapter), packages/shared/src/mask.ts, mask.test.ts | Adapter output type has no field that can hold the secret; the mask function is the only producer of `evidence_masked` | S1 | |
| 3.3 | Layer 3, API: findings ingestion re-masks module 06 evidence server-side | apps/api/src/audits/internal/findings-internal.service.ts, apps/api/src/audits/audit-findings.service.ts | Server never stores worker-supplied evidence for module 06 unmasked | S1 | |
| 3.4 | Layer 4, database: CHECK constraint rejects module 06 evidence that is not the fixed mask | apps/api/db/migrations/0008_audit_findings.sql (`audit_findings_secret_masked`), tests/tenant-isolation/audit-findings-mask.test.ts | Constraint exists, covers NULL evidence, and no later migration drops it | S1 | |
| 3.5 | Findings promoted into the findings table (0010) do not copy raw evidence for module 06 | apps/api/src/findings/promotion.service.ts, 0010_findings_engine.sql | Promotion copies only masked fields; occurrences hold file and line only | S1 | |
| 3.6 | Reports, exports and CSV contain masked evidence only | apps/api/src/reports/report-gather.ts, packages/shared/src/reports.ts, apps/api/src/findings/findings-csv.ts | No query selects a raw column for module 06; the golden report test greps for seeded secrets (runtime: tests/tenant-isolation/reports-retention.test.ts) | S1 | |
| 3.7 | Logs and events never carry evidence or secret-looking values | apps/api/src/audits/events/audit-events.service.ts, workers/audit-worker/src/log.ts, tools/accuracy-harness/src/run-normalize.ts | Event payload sanitiser truncates strings and depth; log helper has no evidence field; run-normalize refuses to write secret-looking text | S1 | |
| 3.8 | Dependencies module (05) never goes through secret mask rules and holds no secrets | findings-internal.service.ts, docs/decisions/D-2026-14-secret-masking.md | Mask branch is keyed on module id '06' only; SBOM contains no environment or file contents | S2 | |

## 4. Worker token scopes

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 4.1 | Token is HMAC-signed, expiring, `typ: 'worker'`, constant-time compare, bounded length | apps/api/src/worker-auth/worker-token.ts, worker-token.spec.ts | Uses `timingSafeEqual`, rejects expired and over-long tokens, error messages do not echo the token | S1 | |
| 4.2 | Scope enforced per route: 'detect', 'audit', 'delete' | worker-scope.decorator.ts, worker-token.guard.ts, every internal controller | Every internal route has an explicit scope decorator; a detect token fails on audit routes and the reverse | S1 | |
| 4.3 | Token binds to one audit (or snapshot, or deletion); routes compare the path ID with the token ID | apps/api/src/audits/internal/audit-internal.controller.ts, dependencies-internal.controller.ts, findings-internal.controller.ts, apps/api/src/org-settings/source-deletion.service.ts | Path ID mismatch gives 403 or 404 before any DB access | S1 | |
| 4.4 | Org context for internal DB work comes from the token only | audit-internal.service.ts, findings-internal.service.ts, dependencies-internal.service.ts | `withTenant(token.orgId, ...)`; body never supplies org | S1 | |
| 4.5 | Worker secret differs from ingest and session secrets; minimum length enforced at boot | apps/api/src/config/env.schema.ts, worker-token.ts | Distinct env names; schema minimum length 32 or more | S1 | |
| 4.6 | Module state guard: findings and dependencies accepted only while the module is running | audit-internal.service.ts, findings-internal.service.ts, dependencies-internal.service.ts and their specs | Posting after completion or cancel is rejected | S2 | |
| 4.7 | Worker holds no database credentials | workers/audit-worker/src/config.ts, api-client.ts | Worker config has no database URL; all writes go through the API | S1 | |
| 4.8 | Deletion worker takes object keys from the internal endpoint, never the job payload | workers/audit-worker/src/jobs (delete-source), packages/shared/src/settings-api.ts (DeleteJobData) | Job data carries IDs and a token only; keys are fetched from the API | S1 | |

## 5. Internal endpoints exposure

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 5.1 | `/v1/internal/*` is not reachable from the public internet in the reference deployment | infra/*, docs/04 and docs/11 deployment notes, apps/api/src/main.ts | Either network rules block the prefix at the edge, or the review records that the token is the only gate and logs it as a residual risk for the external review | S2 | |
| 5.2 | Internal routes are exempt from CSRF only because they carry no cookie auth | csrf.guard.ts, skip-csrf.decorator.ts, internal controllers | Internal routes reject session cookies and accept only the worker or job token | S1 | |
| 5.3 | Internal routes are not listed in any public API documentation | main.ts, any OpenAPI setup | No docs route lists them (record "no OpenAPI set up" if so) | S3 | |
| 5.4 | Body size parsers: raised limits apply only to specific internal paths | apps/api/src/main.ts | 5 MB findings and 15 MB dependencies parsers are path-scoped and registered before the global 1 MB parser | S2 | |
| 5.5 | Route order: static routes declared before parameter routes (for example `findings/export.csv` and `findings/bulk-acknowledge` before `findings/:id`) | findings.controller.ts, audits.controller.ts, reports.controller.ts | No parameter route shadows a static one | S2 | |

## 6. CSRF, sessions and cookies

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 6.1 | Session cookie flags | apps/api/src/auth/cookies.ts | HttpOnly, Secure outside local dev, SameSite set, Path set, no wider domain than needed; token stored hashed server-side (0004_auth_functions.sql) | S1 | |
| 6.2 | CSRF guard is global and covers every state-changing method | apps/api/src/auth/csrf.guard.ts, csrf.guard.spec.ts, apps/api/src/app.module.ts | Registered as a global guard; POST, PUT, PATCH, DELETE verified; exemptions listed and each justified | S1 | |
| 6.3 | Session guard is global; public routes are explicitly marked | session.guard.ts, session.guard.spec.ts | Default is authenticated; the public list is short and reviewed | S1 | |
| 6.4 | Role checks on owner-only actions (policy update, source deletion, member admin) | roles.guard.ts, roles.decorator.ts, apps/api/src/org-settings/*, reports.controller.ts | Role read from the session membership, not from client input | S1 | |
| 6.5 | Session lifetime, rotation on login, revocation on logout, idle timeout (migration 0014) | auth.service.ts, 0004_auth_functions.sql, the 0014 migration | Fresh token on login; logout revokes server-side; idle rule is in the session lookup function | S2 | |
| 6.6 | Argon2id password hashing with sane parameters; login errors do not reveal whether the email exists | auth.service.ts, auth.service.spec.ts | Argon2id used; same message for unknown email and wrong password | S1 | |
| 6.7 | Login throttling | apps/api/src/auth/login-throttle.ts, login-throttle.spec.ts | Limit 5 per 15 minutes by key hash of ip and email; behaviour when Redis is down is stated in the file and matches the docs | S2 | |
| 6.8 | Redirect targets after login are validated | apps/web/src/lib/safe-next-path.ts, safe-next-path.test.ts | Only same-origin relative paths accepted | S2 | |
| 6.9 | Security headers | apps/api/src/main.ts (helmet), apps/web/next.config.mjs | Helmet active on the API; web headers (CSP, frame-ancestors, nosniff) are either set or recorded as a gap | S2 | |

## 7. MFA (TOTP)

Files come from the MFA workstream; confirm they exist at review time.

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 7.1 | TOTP follows RFC 6238 (SHA-1, 6 digits, 30 s, plus or minus 1 step) using node:crypto only | apps/api/src/auth/mfa/totp.ts and its spec | RFC test vectors appear in the spec; no third-party OTP library | S2 | |
| 7.2 | Secret stored encrypted (AES-256-GCM) with a key from env, random IV per record, auth tag checked | apps/api/src/auth/mfa/* (crypto helper), apps/api/src/config/env.schema.ts | 32-byte key validated at boot; no key default in code; IV never reused | S1 | |
| 7.3 | Replay blocked: a used step cannot be used again, atomically | migration 0013 (`auth_mfa_consume_step`), MFA service | The compare-and-set is inside one SQL function, not read-then-write in application code | S1 | |
| 7.4 | Recovery codes: 10, random, shown once, stored only as keyed hashes, single use | MFA service, migration 0013 | No plaintext column; use is atomic (`auth_mfa_use_recovery`) | S1 | |
| 7.5 | MFA tables have no direct privileges for the app role; only SECURITY DEFINER functions with pinned search_path and REVOKE FROM PUBLIC | migration 0013, tests/tenant-isolation/catalog.test.ts | Privileges and function attributes match; no EXECUTE for PUBLIC | S1 | |
| 7.6 | Password step returns a challenge and sets no cookie when MFA is on; the cookie is set only after the code step | auth.controller.ts, the MFA controller, apps/web/src/app/login | No path sets the session cookie before the second factor | S1 | |
| 7.7 | Challenge token is signed, short-lived, single purpose, and cannot be used as a session | MFA service | Separate signing purpose or secret; expiry of minutes | S1 | |
| 7.8 | Disable and regenerate require a valid code | MFA controller | Both routes verify a code first | S1 | |
| 7.9 | Attempt limiting on the code step | login-throttle.ts, MFA controller | Wrong codes are throttled like passwords | S2 | |

## 8. SQL injection surface

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 8.1 | All queries use bound parameters | grep `.query(` and template strings in apps/api/src | No query string is built from request input by concatenation or interpolation | S1 | |
| 8.2 | Dynamic SQL fragments (ORDER BY, column names, IN lists) come from closed allowlists in code | apps/api/src/findings/findings.service.ts, security/deps.service.ts, overview/overview.service.ts, org-settings/audit-log.service.ts, audit-compare/audit-compare.service.ts | Each dynamic fragment maps from an enum or constant, never from raw input | S1 | |
| 8.3 | LIKE patterns escape `%`, `_` and backslash and are passed as parameters | security/deps.service.ts (inventory search), findings.service.ts (`q`) | Escape function used; pattern bound with `$n` | S2 | |
| 8.4 | Limits and offsets validated and capped by zod before use | packages/shared/src/findings-engine-api.ts, settings-api.ts, deps-api.ts, DTO files | Maximum values present (limit 100 or 200) | S2 | |
| 8.5 | Migrations and SECURITY DEFINER functions use no dynamic SQL, or `format` with `%I` and `%L` | apps/api/db/migrations/*.sql | grep EXECUTE; each use reviewed | S1 | |

## 9. SSE (progress streams) caps

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 9.1 | Stream is authenticated and org-scoped; wrong org gives 404 | apps/api/src/audits/events/audit-events.controller.ts, audit-events.service.ts and specs | Audit is looked up under tenant context before the stream opens | S1 | |
| 9.2 | Caps on concurrent streams per user or org and per audit | audit-events.service.ts, audit-events.types.ts, docs/decisions/D-2026-13-sse-progress.md | A numeric cap exists and the over-cap response is defined | S2 | |
| 9.3 | Heartbeat, idle and maximum lifetime, cleanup on disconnect | audit-events.controller.ts | Timers cleared on close; no unbounded listener growth | S2 | |
| 9.4 | Event payloads bounded and sanitised | audit-events.service.ts (MAX_DEPTH, MAX_EVENT_PAYLOAD_BYTES, string truncation) | Constants exist and are applied before storage and before send | S2 | |
| 9.5 | Replay uses a bounded `Last-Event-ID` window | audit-events.service.ts | Replay limit is a constant | S3 | |

## 10. Reports: signing, CSV and HTML injection

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 10.1 | Download requires a session AND a valid signed token | apps/api/src/reports/reports.controller.ts, report-link.service.ts, report-link.service.spec.ts | Token is HMAC-SHA256 over report ID, user ID and expiry, 5 minute life, constant-time compare, bound to the same user | S1 | |
| 10.2 | Object key read only from the reports table; headers safe | reports.controller.ts, reports.service.ts, report-keys.ts | `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, no key from query or body | S1 | |
| 10.3 | `REPORT_URL_SECRET` is separate from other secrets and length-validated | apps/api/src/config/env.schema.ts, report-link.service.ts | Distinct name; minimum length | S1 | |
| 10.4 | HTML report is self-contained, has no script, and escapes every dynamic string | packages/shared/src/reports.ts (`renderReportHtml`), reports.test.ts | No `<script>`, no event handler attributes, no remote resources; every interpolation passes through the escape function; a test uses an `<img onerror>` payload | S1 | |
| 10.5 | CSV cells beginning with `=`, `+`, `-`, `@`, tab or CR are prefixed with an apostrophe; RFC 4180 quoting | reports.ts (`csvEscapeCell`), apps/api/src/findings/findings-csv.ts, apps/api/src/org-settings/settings-csv.ts and their specs | The same protection in all three exporters, each tested | S2 | |
| 10.6 | Reports never use "secure" as a claim and always contain "Modules not assessed" and "Limitations and assumptions" | reports.ts, reports.test.ts | `buildReportManifest` throws when limitations are empty; sections always rendered | S2 | |
| 10.7 | Report size cap and retention | 0012_reports_retention.sql, reports.service.ts | CHECK size at most 52428800 bytes; expiry honoured on download | S3 | |
| 10.8 | SBOM download authenticated; key from `audit_artifacts` only | apps/api/src/security/deps.controller.ts, deps.service.ts | Key never client supplied; nosniff and attachment headers | S2 | |

## 11. Deletion safety

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 11.1 | Delete-source is owner only and requires the exact project name | apps/api/src/org-settings/source-deletion.service.ts, its controller, packages/shared/src/settings-api.ts (`DeleteSourceRequestSchema`) | Role check plus exact-match comparison server-side | S1 | |
| 11.2 | Request writes an audit log row and a `source_deletions` row, then enqueues | source-deletion.service.ts, audit-log.service.ts, deletion-queue.service.ts | Both rows exist before enqueue; enqueue failure sets status failed, not silently dropped | S2 | |
| 11.3 | Only that project's objects are deleted; keys are server-derived and prefix-checked | workers/audit-worker/src/jobs (delete-source), artifact-keys.ts | Each key begins with the org and project prefix before deletion | S1 | |
| 11.4 | Findings and audit history survive source deletion; only raw source objects go | 0012_reports_retention.sql | `object_deleted_at` marker only; no cascade to findings | S2 | |
| 11.5 | Retention sweeper is org-policy driven, bounded, and cannot cross orgs | apps/api/src/org-settings/org-policy.service.ts, the sweeper file | Each enqueue uses the policy of the owning org; batch size capped | S2 | |
| 11.6 | `source_deletions` privileges limited to SELECT, INSERT and UPDATE of status columns | 0012_reports_retention.sql, tests/tenant-isolation/reports-retention.test.ts | Column-level grant matches the contract | S2 | |

## 12. Logging policy

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 12.1 | No logging of request bodies, cookies, Authorization headers, tokens, passwords, MFA codes, secrets or evidence | grep `console.`, `logger.` and `Logger` in apps, workers and packages; apps/api/src/common/*.ts | Each log call logs IDs, counts, durations or reason codes only | S1 | |
| 12.2 | Exception filters return generic bodies for unexpected errors; no stack traces to clients | apps/api/src/common/all-exceptions.filter.ts, http-exception.filter.ts | 500 bodies carry a request ID only | S2 | |
| 12.3 | Request ID is generated or validated, not echoed raw | apps/api/src/common/request-id.middleware.ts | Format validated before reflection into headers | S3 | |
| 12.4 | Scanner stdout and stderr are not stored unmasked | workers/audit-worker/src/sandbox/container.ts, runners/*.ts | Container output is size-capped and either discarded or masked before logging | S1 | |
| 12.5 | Audit log records security-relevant actions (policy update, source deletion request) and is append-only | apps/api/src/org-settings/audit-log.service.ts, catalog.test.ts | Action names match docs/07; no UPDATE or DELETE grant | S2 | |
| 12.6 | `.env.example` and fixtures contain only obviously fake secrets | .env.example, fixtures/*, scripts/validate-fixtures.mjs | validate-fixtures passes (runtime); no real-looking keys | S1 | |

## 13. Scan sandbox (worker containers)

| # | Item | Files to inspect | Pass criterion | Sev | Result |
|---|---|---|---|---|---|
| 13.1 | Scanner containers: no network, read-only workspace mount, read-only root, capabilities dropped, resource limits, no secrets in env | workers/audit-worker/src/sandbox/container.ts, container.test.ts, scripts/run-scanner.sh, run-trivy-scan.sh (and .ps1) | Flags appear in the argument builder and its test asserts them | S1 | |
| 13.2 | Scanner images pinned; versions recorded in the scanner manifest | workers/scanners/*/Dockerfile, docs/known-unknowns.md | Tag pinned (digest still a TODO until first pull; record it) | S2 | |
| 13.3 | Semgrep rules mounted read-only; no rule from the uploaded source is loaded | workers/audit-worker/src/runners/appsec.ts, rules/semgrep | Rules path is a server-configured directory; project-local semgrep configs are not honoured | S1 | |
| 13.4 | Timeouts yield `error`, never `passed` | runners/*.ts, runner.ts, jobs/audit-run.ts | Timeout maps to ModuleError | S1 | |

## Sign-off

| Item | Value |
|---|---|
| Reviewer (name) | |
| Commit reviewed | |
| Date | |
| Items failed (numbers) | |
| Residual risks accepted by the owner | |
| Items handed to the external review (docs/external-review-brief.md) | |

Reading code is not the same as running it. This review does not replace the runtime suites in docs/phase1-acceptance.md or the external engagements.
