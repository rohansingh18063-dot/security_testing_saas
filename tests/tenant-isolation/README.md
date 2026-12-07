# Tenant isolation tests

Proves that row-level security keeps one organisation's data away from another.
This folder is a standalone package (not a pnpm workspace member). CI runs it with:

```
pnpm --dir tests/tenant-isolation test
```

## What runs

| File | Checks |
|---|---|
| `matrix.test.ts` | Every tenant table x SELECT/INSERT/UPDATE/DELETE x {own org, other org, no context, garbage context}, as `audit_app`. |
| `catalog.test.ts` | `pg_catalog`: forced RLS and a policy on every table with `org_id`; `audit_app` is not superuser/BYPASSRLS and owns nothing; `audit_log` is append-only; `users` is closed; the five `auth_*` functions are SECURITY DEFINER with a pinned `search_path` and no PUBLIC execute. |
| `internal-ingest.test.ts` | The DB pattern of `POST /v1/internal/ingest/result`: a system-user context for org A can update A's uploads and insert A's snapshots, and cannot touch org B's. |
| `catalog.test.ts` (Sprint 3 part) | Forced RLS + policy shape, privileges (audit_events / snapshot_detections have no UPDATE), guard triggers on audits and audit_modules, and the two maintenance functions (SECURITY DEFINER, pinned `search_path`, no PUBLIC execute). |
| `functions.test.ts` | Duplicate emails rejected case-insensitively; expired, revoked and unknown sessions return nothing. |

## Tenant tables covered

| Table | Own org may | Notes |
|---|---|---|
| `organizations` | SELECT | keyed by its own `id` |
| `org_members` | SELECT | |
| `sessions` | SELECT | |
| `projects` | SELECT, INSERT, UPDATE, DELETE | `last_snapshot_id` must not reference another org's snapshot |
| `audit_log` | SELECT, INSERT | append-only |
| `uploads` | SELECT, INSERT, UPDATE | no DELETE |
| `snapshots` | SELECT, INSERT | immutable: no UPDATE, no DELETE |
| `org_policies` | SELECT, UPDATE | one row per org (INSERT only by `auth_create_account`); no DELETE |
| `snapshot_detections` | SELECT, INSERT | immutable: no UPDATE, no DELETE |
| `audits` | SELECT, INSERT, UPDATE | no DELETE; transition guard + same-project snapshot trigger |
| `audit_modules` | SELECT, INSERT, UPDATE | no DELETE; transition guard |
| `audit_events` | SELECT, INSERT | append-only: no UPDATE, no DELETE |
| `audit_findings` | SELECT, INSERT | append-only; module 06 evidence must be the fixed mask (CHECK); parent-audit trigger |
| `audit_dependencies` | SELECT, INSERT | Sprint 5; append-only; parent-audit trigger |
| `audit_artifacts` | SELECT, INSERT | Sprint 5; append-only; size (<= 50 MiB) and sha256 (32 bytes) CHECKs; one SBOM per audit |
| `audit_dependency_scans` | SELECT, INSERT | Sprint 5; append-only; one row per audit; parent-audit trigger |

`matrix.test.ts` also has by-id cross-tenant checks for uploads, manifests, snapshots and projects.

Sprint 3 files:

| File | Checks |
|---|---|
| `audit-state-machine.test.ts` | The SQL guard triggers against every legal and illegal (from, to) pair for audits and modules; terminal rows immutable; `running -> pending` for modules only; `org_id`/`project_id`/`snapshot_id` immutable; an audit's snapshot must belong to the same org and project. |
| `maintenance.test.ts` | `audit_find_stale_modules` returns only `running` modules past the heartbeat timeout, across orgs, ids only; `audit_find_overdue_audits` likewise. Seeds committed rows. |
| `audits-cross-tenant.test.ts` | Org B cannot read or modify org A's audits, modules, events, policies or detections by id; append-only tables; default `org_policies` row. Includes two tests for a known gap: FKs bypass RLS, so a B-labelled `audit_modules` / `audit_events` row can reference A's audit unless a trigger forbids it. |

Sprint 4 file:

| File | Checks |
|---|---|
| `audit-findings-mask.test.ts` | Module 06 inserts with a fake token, a prefix plus extra characters, a 13th star, or a 24-character token-like title/description fail with SQLSTATE 23514; `AKIA************` and `************` succeed; module 01 is exempt; duplicates are rejected or ignored; org B cannot read, label as org A, or attach to org A's audit; UPDATE/DELETE denied. `catalog.test.ts` also checks the `audit_findings_secret_masked` CHECK, the BEFORE INSERT trigger and the missing UPDATE/DELETE grants. |

Sprint 5 file:

| File | Checks |
|---|---|
| `audit-findings-package.test.ts` | New `audit_findings` package columns; the same CVE on two packages (or two versions) in one lockfile inserts both rows; an exact duplicate is ignored by `ON CONFLICT DO NOTHING`; module 05 long advisory titles are not hit by the Secrets mask CHECK while module 06 still is; CHECKs on `audit_artifacts` and `audit_dependencies`; org B cannot read, label as org A, or attach to org A's dependencies, scans, artifacts or findings; append-only. `catalog.test.ts` also checks RLS, privileges, parent triggers, the artifact CHECKs and the new dedupe index. The matrix only asserts cross-tenant for own-org INSERT on `audit_artifacts` and `audit_dependency_scans` (unique keys on the seeded audit); the new file covers own-org inserts on a fresh audit. |

Sprint 11 file (workstream B, migration 0011; written without being run):

| File | Checks |
|---|---|
| `coverage-scores.test.ts` | `check_results` and `score_summaries` (both append-only, SELECT/INSERT): own-org/other-org/no-context/garbage-context matrix; forced RLS with USING and WITH CHECK; no UPDATE/DELETE/TRUNCATE grants; BEFORE INSERT parent-visibility trigger; outcome CHECK with exactly the five distinct states (a value like `secure` is rejected); `UNIQUE (audit_id, module_id, check_id)`; one summary per audit (PK `audit_id`); org B cannot read, label as org A, or attach rows to org A's audit. Seeds its own committed rows and fresh audits. The generic RLS loop in `catalog.test.ts` also covers both tables automatically. |

| Table | Own org may | Notes |
|---|---|---|
| `check_results` | SELECT, INSERT | append-only; outcome CHECK; unique per audit/module/check; parent-audit trigger |
| `score_summaries` | SELECT, INSERT | append-only; one row per audit; parent-audit trigger |

Sprint 6 files (findings engine, migration 0010; helpers in `setup/findings-seed.ts`):

| File | Checks |
|---|---|
| `findings-catalog.test.ts` | `findings`, `finding_occurrences`, `finding_events`: `org_id` NOT NULL, forced RLS, policy with USING and WITH CHECK, SELECT/INSERT but never DELETE/TRUNCATE, BEFORE INSERT parent trigger; `finding_events` has no UPDATE; `findings` has a BEFORE UPDATE guard trigger, UNIQUE `(project_id, fingerprint)`, the status CHECK and the contract columns; UNIQUE `(finding_id, audit_id)` on occurrences. |
| `findings-lifecycle.test.ts` | The SQL guard trigger against every legal and illegal status transition; `accepted_risk` / `false_positive` rejected without a justification event in the same transaction (none, NULL, blank, other finding, earlier transaction); `verified_resolved` rejected without a `verified` event carrying evidence; immutable columns (`org_id`, `project_id`, `fingerprint`, `module_id`, `rule_id`, `first_seen_audit_id`); duplicate fingerprint/occurrence; events append-only; no DELETE; org B cannot read, update, label as org A, or attach findings, occurrences or events to org A. |
| `matrix.test.ts` (Sprint 6 rows) | `findings` (SELECT, INSERT, UPDATE; no DELETE), `finding_occurrences` (SELECT; no DELETE), `finding_events` (SELECT, INSERT; append-only). Committed seed rows for orgs A and B are created in `beforeAll`. |

Sprint 12 file (workstream F, migration 0012; written without being run):

| File | Checks |
|---|---|
| `reports-retention.test.ts` | Own matrix rows for `reports` (SELECT, INSERT; append-only) and `source_deletions` (SELECT, INSERT, UPDATE; no DELETE) in own/other/no/garbage context. Catalog: forced RLS with USING and WITH CHECK, no DELETE/TRUNCATE/table-level UPDATE, BEFORE INSERT parent trigger; column-level UPDATE on `source_deletions` limited to `status`, `error`, `finished_at`; on `snapshots` limited to `object_deleted_at`; `uploads.object_deleted_at` updatable. `org_policies.source_retention_days` / `report_retention_days` defaults (30 / 90) and CHECKs (>= 0 / >= 1). Cross-tenant: org B cannot read org A's reports, cannot set `object_deleted_at` on A's snapshots or uploads, cannot touch A's `source_deletions` or retention policy, and cannot attach rows to A's audit or project. Also: `object_deleted_at` cannot be cleared once set, one active deletion per project, new deletions start queued, completed deletions are immutable. |

| Table | Own org may | Notes |
|---|---|---|
| `reports` | SELECT, INSERT | append-only; format / size (<= 50 MiB) / hash / expiry CHECKs; parent-audit trigger |
| `source_deletions` | SELECT, INSERT, UPDATE of `status`, `error`, `finished_at` | no DELETE; transition guard; one active row per project |

The matrix rows live in `reports-retention.test.ts` (not `matrix.test.ts`) so parallel workstreams do not edit the same file. The generic RLS loop in `catalog.test.ts` covers both tables automatically.

## Environment

- `DATABASE_MIGRATION_URL`: role `audit_migrator`. Seeding and catalog reads only.
- `DATABASE_URL`: role `audit_app`. All assertions.

The database must already have the roles (`infra/postgres/init/00-roles.sql`) and migrations
(`pnpm --dir apps/api exec tsx db/migrate.ts`) applied. Tests create uniquely named orgs and
never delete them; use a throwaway database.

## Adding a tenant table requires a row here

1. Add a row to `TABLES` in `matrix.test.ts` (select/insert/update/delete SQL and what the own org may do).
2. If it has an `org_id` column, `catalog.test.ts` picks it up automatically and fails until
   the migration has `ENABLE` + `FORCE ROW LEVEL SECURITY` and at least one policy.
3. If it must be append-only, mark update/delete as `denied` and add a privilege check in `catalog.test.ts`.

A pull request that adds a tenant table without these is not mergeable.
