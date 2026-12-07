# phase2-db: migrations 0016-0020 and tenant isolation

## Commands
- Env: `set -a; . ./.env; set +a`; Postgres container audit-postgres-1 was already healthy (55432), not restarted.
- `cd apps/api && pnpm run migrate`: applied 0016, 0017, 0018, 0019, 0020 cleanly (no SQL edits). Second run: "database is up to date" (all skip).
- `cd tests/tenant-isolation && npx vitest run`: 17 files, 955/955 passed (Phase 1 baseline 814; Phase 2 github files 87; new phase2-schema 54).

## Changes
- NEW tests/tenant-isolation/phase2-schema.test.ts (54 tests): 0017-0020 tables (architecture_nodes/edges, api_endpoints, db_entities/relations, suppressions, snapshot_manifests): forced RLS, app policy on app.current_org_id, no TRUNCATE/PUBLIC grants, append-only (no UPDATE/DELETE incl. column level, 42501 in practice), parent same-org triggers, own/none/garbage/foreign contexts, cross-tenant insert rejection, manifest key checks.
- catalog.test.ts: 9 Phase 2 tables added to the "expected tables with org_id" guard only. Not added to the no-UPDATE/DELETE lists (github tables legitimately have UPDATE/DELETE; suppressions has column UPDATE on expires_at).
- github-matrix.test.ts kept as separate file instead of pasting rows into matrix.test.ts (equivalent coverage).
- CONTRACT-CHANGES.md: one line appended.

## Verified specifically
- github_webhook_deliveries: no table/column privileges for audit_app or PUBLIC.
- github_webhook_seen, github_webhook_find_org: SECURITY DEFINER, owner audit_migrator, proconfig search_path=pg_catalog, public, no PUBLIC EXECUTE, audit_app EXECUTE.
- Global unique index github_installations_installation_id_uq; a second org inserting the same installation_id gets 23505.
- snapshots_commit_sha_hex CHECK (lowercase 40 hex); short, non-hex, uppercase and 41-char values rejected.
- suppressions: no DELETE, no table-level UPDATE, column UPDATE only on expires_at; trigger forbids clearing/extending expires_at.
- snapshot_manifests and architecture/api/db tables: SELECT+INSERT only, RLS forced.

## Defects
- No real isolation or SQL defect found. No RLS assertion weakened. (Initial test-authoring errors only: ambiguous bind-param types, and an over-broad edit of catalog.test.ts that I reverted.)

## Notes for the owner
- github_webhook_purge (extra function, SECURITY DEFINER, audit_app can execute) lets any tenant session purge the global webhook dedupe table; its body only deletes rows older than max(p_days,7) days (verified), so impact is limited.
- Suppression guard allows finding-scope rows with NULL expires_at to get a date later; clearing is blocked.
