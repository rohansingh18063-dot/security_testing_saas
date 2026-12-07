# Database (PostgreSQL 16)

Plain SQL migrations in `migrations/NNNN_name.sql`, applied in order by `migrate.ts`
(`pg` driver) as role `audit_migrator`, which **owns** every table and function.
The API connects as `audit_app`: not superuser, not BYPASSRLS, owns nothing.
Each migration file wraps itself in `BEGIN; ... COMMIT;`, so the runner must not
open its own transaction around it.

Roles and the database-level grants are created once by
`infra/postgres/init/00-roles.sql`; migrations never create roles.

## Migrations

| File | Contents |
|---|---|
| 0001_roles_and_extensions | pgcrypto, schema grants, default privileges (app gets DML on new tables; no PUBLIC EXECUTE on new functions) |
| 0002_core_tables | the six tables below, indexes, `set_updated_at()` trigger |
| 0003_rls_policies | ENABLE + FORCE RLS, policies, exact per-table grants for `audit_app` |
| 0004_auth_functions | the five `SECURITY DEFINER` auth functions |
| 0005_directory_functions | `auth_get_user_public`, `org_member_directory` (`SECURITY DEFINER` read-only lookups) |
| 0006_projects_uploads | extends `projects`; adds `uploads` and `snapshots` with RLS and grants. No 0007: `audit_log.action` is free text, so the new `project.created` / `upload.*` actions need no schema change |
| 0007_audits | Sprint 3: `org_policies`, `snapshot_detections`, `audits`, `audit_modules`, `audit_events` with RLS and grants; transition guard triggers; `audits` snapshot/project check trigger; `auth_create_account` re-created to insert the default policy row; two cross-tenant maintenance functions |
| 0008_audit_findings | Sprint 4: append-only `audit_findings` with RLS, SELECT/INSERT grants, dedupe unique constraint (`NULLS NOT DISTINCT`, needs PG 15+), secret-mask CHECK for module `06`, parent-audit trigger |
| 0009_dependencies | Sprint 5: package columns on `audit_findings`; dedupe constraint replaced by a unique index that includes package name and installed version; append-only `audit_dependencies`, `audit_artifacts`, `audit_dependency_scans` with RLS, SELECT/INSERT grants and parent-audit triggers |
| 0011_check_results_scores | Coverage and scores: append-only `check_results` (five-state outcome CHECK, unique `(audit_id, module_id, check_id)`) and `score_summaries` (one row per audit), RLS, SELECT/INSERT grants, parent-audit triggers |
| 0010_findings_engine | Sprint 6: `findings` (project-level, unique `(project_id, fingerprint)`), append-only `finding_occurrences` and `finding_events`; status transition guard trigger, justification/evidence enforcement, immutable columns, parent-visibility triggers, RLS |
| 0012_reports_retention | Workstream F: `reports` (SELECT/INSERT only), `org_policies.source_retention_days` / `report_retention_days`, `object_deleted_at` on `snapshots` and `uploads` (column-level UPDATE), `source_deletions` (column-level UPDATE, one active request per project), parent triggers, RLS |

## Tables

| Table | Tenant-scoped | `audit_app` access | Notes |
|---|---|---|---|
| `users` | No (global) | none; RLS on, no app policy | via `auth_*` functions only. Unique on `lower(email)` |
| `organizations` | Yes (`id` = org) | SELECT, UPDATE | created only by `auth_create_account` |
| `org_members` | Yes (`org_id`) | SELECT, INSERT, UPDATE, DELETE | roles `owner` / `member`; unique `(org_id, user_id)` |
| `sessions` | Yes (`org_id`) | SELECT only | stores SHA-256 `token_hash` (bytea, unique), never the token; written only by functions |
| `projects` | Yes (`org_id`) | SELECT, INSERT, UPDATE, DELETE | Sprint 2 (0006) adds `description`, `main_branch` (renamed from `default_branch`), `last_snapshot_id` (FK, ON DELETE SET NULL); `source_type` defaults to `zip`; `detected_stack` is now a JSON array (default `[]`); name unique per org on `lower(name)` among non-archived rows |
| `uploads` | Yes (`org_id`) | SELECT, INSERT, UPDATE | one row per ZIP upload; `status` uploading/uploaded/validating/accepted/rejected/error; `sha256` bytea, `object_key`, `rejection_code`/`rejection_detail`, `manifest` jsonb. Index `(org_id, project_id, created_at desc)` |
| `snapshots` | Yes (`org_id`) | SELECT, INSERT | immutable accepted-source snapshot; `upload_id` unique, `content_hash` bytea (32 bytes), `file_count`, `total_bytes`, `object_key`. No UPDATE/DELETE grant |
| `audit_log` | Yes (`org_id`) | SELECT, INSERT | append-only: no UPDATE/DELETE grant or policy |
| `org_policies` | Yes (`org_id`, also PK) | SELECT, INSERT, UPDATE | `mode_b_enabled`, `live_scans_enabled` (both default false), `llm_policy` (disabled/zdr_only/redacted/allow_all, default zdr_only), `monthly_ai_budget_cents`. Default row inserted by `auth_create_account`; backfilled for existing orgs by 0007 |
| `snapshot_detections` | Yes (`org_id`) | SELECT, INSERT | one row per snapshot (`snapshot_id` PK); `detector_version`, `detected` jsonb (DetectionResult). No UPDATE/DELETE grant |
| `audits` | Yes (`org_id`) | SELECT, INSERT, UPDATE | status created/queued/running/completed/completed_partial/failed/cancelled; `plan` jsonb computed server-side; `cancel_requested`; `deadline_at`. Guard triggers below |
| `audit_modules` | Yes (`org_id`) | SELECT, INSERT, UPDATE | one row per planned module, unique `(audit_id, module_id)`; status pending/running/completed/not_assessed/not_applicable/error/skipped/cancelled; `attempts`, `error_kind`, `heartbeat_at`. Cascades from `audits` |
| `audit_events` | Yes (`org_id`) | SELECT, INSERT | append-only SSE/replay log; unique `(audit_id, seq)`; no UPDATE/DELETE grant |
| `audit_findings` | Yes (`org_id`) | SELECT, INSERT | Sprint 4 (0008). Normalized scanner findings; append-only (no UPDATE/DELETE grant). Unique `(audit_id, module_id, scanner, rule_id, file_path, line)` `NULLS NOT DISTINCT` so worker retries use `ON CONFLICT DO NOTHING`. Indexes `(org_id, audit_id, module_id)` and `(org_id, created_at desc)` |
| `audit_dependencies` | Yes (`org_id`) | SELECT, INSERT | Sprint 5 (0009). Package inventory per audit (`ecosystem`, `name`, `version`, `relationship` direct/indirect/unknown, `licenses` text[], `file_path`). Append-only; unique `(audit_id, ecosystem, name, version, file_path)`; indexes `(org_id, audit_id)` and `(audit_id, ecosystem, name)` |
| `audit_artifacts` | Yes (`org_id`) | SELECT, INSERT | Sprint 5 (0009). Reference to the SBOM object in S3: `kind` (`sbom_cyclonedx`), `object_key`, `size_bytes` (max 50 MiB), `sha256` bytea (32 bytes). Unique `(audit_id, kind)`. The download key is read from here, never from user input |
| `audit_dependency_scans` | Yes (`org_id`) | SELECT, INSERT | Sprint 5 (0009). One row per audit (`audit_id` PK): scanner and version, vulnerability DB `db_updated_at` / `db_downloaded_at` / `db_version`, per-ecosystem coverage in `ecosystems` jsonb (assessed flag and reason code) |
| `check_results` | Yes (`org_id`) | SELECT, INSERT | 0011. One row per planned check per audit: `outcome` passed/failed/not_assessed/not_applicable/error, `reason_code`, `reason`, `mandatory`. Append-only; unique `(audit_id, module_id, check_id)`; index `(org_id, audit_id)` |
| `score_summaries` | Yes (`org_id`) | SELECT, INSERT | 0011. One row per audit (`audit_id` PK): `formula_version`, `summary` jsonb (ScoreSummary), `partial`, `readiness`. Append-only; index `(org_id, created_at desc)` |
| `findings` | Yes (`org_id`) | SELECT, INSERT, UPDATE (listed columns only) | Sprint 6 (0010). One row per `(project_id, fingerprint)`; `status` open/acknowledged/accepted_risk/false_positive/verified_resolved/reopened. See "Findings engine guards (0010)" |
| `finding_occurrences` | Yes (`org_id`) | SELECT, INSERT | Sprint 6 (0010). Where a finding was seen per audit; unique `(finding_id, audit_id)`. Append-only |
| `finding_events` | Yes (`org_id`) | SELECT, INSERT | Sprint 6 (0010). Lifecycle history (`id` bigserial); append-only |
| `reports` | Yes (`org_id`) | SELECT, INSERT | 0012. Generated report object reference: `format` html/json/csv, `object_key`, `size_bytes` (max 50 MiB), `sha256` bytea (32 bytes), `manifest_hash`, `created_by`, `expires_at`. No UPDATE/DELETE grant; the download key is read from here only |
| `source_deletions` | Yes (`org_id`) | SELECT, INSERT, UPDATE (`status`, `error`, `finished_at` only) | 0012. Raw-source deletion requests; status queued/running/completed/failed; unique active (queued/running) request per project |

## Reports and retention (0012)

- **`org_policies`** gains `source_retention_days` (default 30, CHECK >= 0; 0 = delete the raw source when an audit finishes) and `report_retention_days` (default 90, CHECK >= 1). Grants unchanged (0007 table-level UPDATE).
- **`object_deleted_at`** on `snapshots` and `uploads`: set once when the raw object is deleted (trigger forbids changing it afterwards). `snapshots` gets a column-level `UPDATE (object_deleted_at)` only, so it stays otherwise immutable. `uploads` already had table-level UPDATE from 0006; the extra column grant is redundant and kept for intent.
- **`source_deletions`**: insert must be `queued`; transitions queued to running/completed/failed, running to completed/failed/queued, failed to queued; `completed` is immutable; `finished_at` is set exactly for completed/failed. A partial unique index allows one active request per project (callers treat 23505 as "already queued").
- **Parent visibility:** `reports` reuses `audit_child_check_parent()`; `source_deletions` has its own project trigger (23503).
- **`audit_log`:** unchanged. Index `(org_id, created_at DESC)` already existed from 0002.
- **Expiry deletes** of `reports` rows are not possible as `audit_app` (no DELETE); the retention job must delete objects and mark/clean rows via a migrator-owned path or leave the rows (decision for the integrator, see docs/integration/f2-db-reports-retention.md).

## Findings engine guards (0010)

- **Transitions** (`finding_transition_allowed`, mirrors `canTransitionFinding`): open to acknowledged, accepted_risk, false_positive or verified_resolved; acknowledged to accepted_risk, false_positive, verified_resolved or reopened; reopened to acknowledged, accepted_risk, false_positive or verified_resolved; accepted_risk, false_positive and verified_resolved to reopened only. New rows must be `open`. Violations raise 23514.
- **Evidence in the same transaction** (matched by `finding_events.created_at = now()`; never set `created_at` on these events): accepted_risk needs an event of type `accept_risk` or `accepted_risk` with a non-blank justification; false_positive needs type `false_positive` with a non-blank justification; verified_resolved needs type `verified` whose payload has non-empty `auditId` and `scanner`. The database cannot tell the system from a user, so "verified_resolved is never manual" is enforced by the API.
- **Immutable:** `org_id`, `project_id`, `fingerprint`, `module_id`, `rule_id`, `first_seen_audit_id` (only the FK action may null it). `audit_app` also has no UPDATE grant on these columns.
- **Trigger-owned columns:** `reopen_count` (+1 on entry into `reopened`, otherwise unchanged) and `accepted_until` (cleared when leaving accepted_risk).
- **Parent visibility:** triggers require project, audits, finding and audit finding to be visible under RLS and of the same org (23503).
- **Extra column:** `findings.confidence` (not in the original contract column list; the summary DTO needs it).

## Dependencies changes (0009)

- **Package columns on `audit_findings`:** `package_ecosystem`, `package_name`, `installed_version`, `fixed_version`, `advisory_ids` (text[], default `{}`), `cvss_score` (numeric(4,1)). Only module `05` fills them.
- **Dedupe index.** The 0008 constraint `audit_findings_dedupe` is dropped and recreated as a unique index over `(audit_id, module_id, scanner, rule_id, file_path, line, coalesce(package_name,''), coalesce(installed_version,''))` `NULLS NOT DISTINCT`. Reason: two packages hit by the same CVE in the same lockfile would otherwise collide and one finding would be lost. `INSERT ... ON CONFLICT DO NOTHING` without a conflict target keeps working because it reacts to any unique index. Code that names the constraint (`ON CONFLICT ON CONSTRAINT audit_findings_dedupe`) would break; none exists.
- **Secrets CHECK untouched.** `audit_findings_secret_masked` only applies to `module_id = '06'`; module `05` findings have no evidence snippet and are not constrained by it.
- All three new tables are append-only for `audit_app` and use the `audit_child_check_parent()` trigger from 0007.

## Findings guards (0008)

- **No secret values.** CHECK `audit_findings_secret_masked`: for `module_id = '06'`, `evidence_masked` must be non-null and match `^[A-Za-z0-9_-]{0,4}\*{12}$` (fixed mask, optional public rule prefix), and `title` / `description` must not contain a 20+ character run of `[A-Za-z0-9+/=_-]`. Violations raise SQLSTATE 23514, which the API maps to 400 `unmasked_evidence`. This is the database layer of four (adapter drops values, shared validator, this CHECK, API mapper and web re-check). The regex is deliberately coarser than `containsLikelySecret` in `@audit/shared`; keep `MASK_FIXED` and the prefix rule in sync.
- **Cross-tenant attach.** `BEFORE INSERT` trigger `audit_findings_check_parent` reuses `audit_child_check_parent()` from 0007 (SECURITY INVOKER): the audit must be visible under RLS and belong to the same org (23503).
- **Append-only.** `audit_app` has no UPDATE or DELETE; rows leave only through `ON DELETE CASCADE` from `audits` / `organizations`.

## Audit guard triggers (0007)

`BEFORE UPDATE` triggers enforce, in the database, the same transition tables as
`canTransitionAudit` / `canTransitionModule` in `@audit/shared`. Keep the two in sync.
A terminal row rejects every UPDATE; a no-op status on a non-terminal row is allowed
(so `cancel_requested`, `heartbeat_at`, `attempts` can change). Violations raise
SQLSTATE 23514.

| Table | Allowed transitions | Immutable columns |
|---|---|---|
| `audits` | created to queued or cancelled; queued to running, cancelled or failed; running to completed, completed_partial, failed or cancelled; terminal (completed, completed_partial, failed, cancelled) immutable | `org_id`, `project_id`, `snapshot_id` |
| `audit_modules` | pending to running or any terminal; running to any terminal or back to pending (retry); terminal (completed, not_assessed, not_applicable, error, skipped, cancelled) immutable | `org_id`, `audit_id`, `module_id` |

`BEFORE INSERT` on `audits` (`audits_check_snapshot`, SECURITY INVOKER) requires the
snapshot to belong to the same org and project, mirroring the 0006 `last_snapshot_id`
trigger: RLS hides other tenants' snapshots, so a cross-tenant reference fails (23503).

## Cross-tenant maintenance functions (0007; SECURITY DEFINER, read-only, EXECUTE for `audit_app` only)

For the sweeper, which has no tenant context. They return ids only; the sweeper then
fixes each row through `withTenant`.

| Function | Returns |
|---|---|
| `audit_find_stale_modules(p_heartbeat_timeout_seconds)` | `(org_id, audit_id, module_id)` of `running` modules whose `heartbeat_at` (or `started_at` if none) is older than the timeout |
| `audit_find_overdue_audits()` | `(org_id, audit_id)` of non-terminal audits with `deadline_at` in the past |

## Tenant context (GUCs)

| Setting | Meaning |
|---|---|
| `app.current_org_id` | tenant uuid; every policy compares `org_id` to it |
| `app.current_user_id` | acting user uuid (for auditing and future per-user policies) |

Set per transaction with `set_config('app.current_org_id', $1, true)` (the `true`
makes it transaction-local). With no context set, queries see zero rows and
writes fail the policy check. Policies use
`nullif(current_setting('app.current_org_id', true), '')::uuid` because Postgres
returns `''` (not NULL) for a custom setting that was set earlier on the same
connection; the `nullif` keeps that case from raising a cast error.

`FORCE ROW LEVEL SECURITY` also binds the owner, so each table has a
`migrator_all` policy `TO audit_migrator`. Only the migrator and the
`SECURITY DEFINER` functions use it; `audit_app` never matches it.

## Auth functions (SECURITY DEFINER, owner `audit_migrator`, EXECUTE for `audit_app` only)

| Function | Returns |
|---|---|
| `auth_create_account(p_email, p_password_hash, p_org_name)` | `(user_id, org_id)`; creates user, org, owner membership, `auth.signup` audit row. Duplicate email raises SQLSTATE 23505 |
| `auth_get_user_by_email(p_email)` | `(user_id, password_hash, org_id, role, mfa_enabled)`; zero rows if unknown/disabled/no membership |
| `auth_create_session(p_user_id, p_org_id, p_token_hash, p_expires_at, p_ip, p_user_agent)` | session id; writes `auth.login` audit row, sets `last_login_at`; non-member raises 42501 |
| `auth_get_session(p_token_hash)` | `(session_id, user_id, org_id, role, expires_at)` for non-expired, non-revoked, non-idle (30 minutes, migration 0014) sessions only. VOLATILE since 0014: it refreshes `sessions.last_seen_at`, at most once per minute |
| `auth_revoke_session(p_token_hash)` | void; idempotent; writes `auth.logout` when something was revoked |

All use `SET search_path = pg_catalog, public`, schema-qualified table names, and
`REVOKE ... FROM PUBLIC` before the grant to `audit_app`.

## Directory functions (migration 0005, same hardening)

| Function | Returns |
|---|---|
| `auth_get_user_public(p_user_id)` | `(user_id, email)`; no password hash; zero rows for an unknown id |
| `org_member_directory(p_org_id)` | `(user_id, email, role)` of the org's members. Returns zero rows unless `p_org_id` equals `app.current_org_id`, so a tenant cannot list another tenant. Call inside `withTenant` |

## Rule: adding a tenant table

A new tenant table is not done until it has all four:

1. an `org_id uuid NOT NULL REFERENCES organizations (id)` column plus an index on it;
2. `ENABLE` and `FORCE ROW LEVEL SECURITY`;
3. a policy with both `USING` and `WITH CHECK` pinned to `app.current_org_id`
   (plus a `migrator_all` policy `TO audit_migrator`), and explicit `REVOKE ALL` / `GRANT`
   for `audit_app` listing only the verbs it needs;
4. an isolation test row: the cross-tenant test seeds a row in two orgs and asserts
   org A sees only its own, cannot insert or update into org B, and sees nothing
   with no context set.

## Known deferrals

- `audit_log` is not partitioned yet (docs/06 plans monthly partitions).
- Roles `admin`, `viewer`, `auditor` arrive in later sprints. TOTP storage exists since 0013 (`user_mfa`, `user_mfa_recovery`, `auth_mfa_*` functions); nothing has been run.
- Since 0014 `auth_get_session` is no longer read-only: it updates `sessions.last_seen_at` (idle timeout). `last_used_at` is still not touched.
