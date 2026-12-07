# Phase 3-7 database part (migrations 0021-0034, tenant isolation)

## Environment
- Docker Desktop engine was NOT running at start (npipe missing). I started Docker Desktop; containers audit-postgres-1, audit-redis-1, audit-s3-rustfs, audit-clamd came up on their own. synora-* and host 5432/6379 untouched.

## Commands and results
- `set -a; . ./.env; set +a; cd apps/api && pnpm run migrate`: first run applied 0021-0034 cleanly (14 files); second run "database is up to date".
- After fixing 0024 (checksum guard refuses edited applied files) I reset the audit Postgres volume per docs/test-run/p10-db-isolation.md (compose project audit only) and re-applied from empty: "applied 34 migration(s)", second run no-op.
- Numbering: 0001-0034 contiguous (34 files, 0023_reserved_noop.sql present). `.github/workflows/ci.yml` reads the list from disk, requires contiguity from 0001 and `>= 34`: matches the files. No change needed.
- `cd tests/tenant-isolation && npx vitest run` (env from .env): before fixes 972 passed / 13 failed (985); final, run twice: **19 files, 1050/1050 passed** (baseline 955 in 17 files + remediation-db 30 + new phase37-catalog 65).

## Defects fixed
1. REAL (migration 0024): `remediation_current_user()` had EXECUTE only for audit_migrator (default privileges revoke PUBLIC); the approval and patch triggers run as audit_app, so every approval insert failed 42501 (12 tests). Added `GRANT EXECUTE ... TO audit_app`.
2. REAL (apps/api/db/migrate.ts): default privileges gave audit_app SELECT/INSERT/UPDATE/DELETE on `schema_migrations`, so the runtime role could rewrite migration checksums. Added `REVOKE ALL ON schema_migrations FROM audit_app` right after the CREATE TABLE.
3. Wrong test (reports-retention): format CHECK test used 'pdf' as the invalid value; 0030 makes 'pdf' valid. Now 'docx' is invalid and pdf is asserted accepted.
4. Wrong test (remediation-db): happy-path event order used `order by created_at, id` (same transaction timestamp, random uuid, flaky). Now compares (from>to) pairs as a set.
All logged in docs/test-run/CONTRACT-CHANGES.md. No RLS assertion weakened.

## New test: tests/tenant-isolation/phase37-catalog.test.ts (65 tests, pg_catalog driven)
- every public table (except schema_migrations): ENABLE + FORCE RLS; tables without org_id must be in a reviewed GLOBAL list (plans, live_global_kill, billing_webhook_events, github_webhook_deliveries, status_*, compliance_*, users, user_mfa*, organizations, schema_migrations)
- every tenant table: audit_app policies with USING / WITH CHECK on app.current_org_id (per command type); tables audit_app cannot touch (sso_login_states) are asserted to have no access
- grants: never TRUNCATE/REFERENCES/TRIGGER; no PUBLIC table ACL; 36 append-only tables are SELECT+INSERT only (no UPDATE, DELETE, column UPDATE); DELETE allowed only on a reviewed list of 6 new tables; read-only globals; no-access tables
- functions: none executable by PUBLIC; every SECURITY DEFINER has fixed search_path (pg_catalog first or pg_temp last) and is owned by audit_migrator; every non-trigger function is executable by audit_app (would have caught defect 1); 14 named definer functions checked
- behaviour: for every selectable tenant table, no context and a random org see 0 rows, and a real org sees no foreign row; BEFORE UPDATE/DELETE triggers on support_access_actions.

## Observations for the owner (not changed)
- compliance_assessments, compliance_evidence, status_incidents, status_incident_updates: global tables with policy `USING true / WITH CHECK true` for audit_app (read/write). By design no tenant data, but any code path on the runtime pool can write operator SOC 2 evidence and status incidents; protection is only the staff-token API. Consider a separate role or a staff-only SECURITY DEFINER path.
- organizations has audit_app UPDATE; users/user_mfa have no audit_app access (definer functions only): fine.
- The behavioural cross-tenant matrix for the new tables other than remediation (live, sandbox, llm, sso, billing, keys) is catalog-level plus the generic read-isolation test; per-table insert/update cross-tenant tests are not written (staged data seeds absent).
