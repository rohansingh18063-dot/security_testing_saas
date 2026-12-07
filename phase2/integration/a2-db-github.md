# a2-db-github integration (migration 0016)

Files: `apps/api/db/migrations/0016_github.sql`, `apps/api/db/README-0016.md` (copy both to the live repo at the same paths).

- Migration lists: any migrate script or CI step that enumerates 0001-0015 must include 0016 (hardcoded lists not verified).
- Tenant-isolation tests to add: github_installations and github_repos cross-org SELECT/INSERT/DELETE denied; `audit_app` has no privilege on `github_webhook_deliveries` (expect 42501); `github_webhook_seen` returns true then false; `github_webhook_find_org` returns ids only; cross-org `projects.github_repo_row_id` and `github_repos.installation_row_id` rejected (23503).
- Existing tests asserting "every table has a tenant policy for audit_app" must exempt `github_webhook_deliveries` (RLS forced, deliberately no audit_app policy).
- API (a3) usage: `SELECT github_webhook_seen($1)` only after HMAC verification; `SELECT * FROM github_webhook_find_org($1)` outside withTenant (same non-tenant path the auth functions use), then withTenant(orgId) per returned row; ingest-result idempotency by looking up the live (project_id, commit_sha) snapshot (unique index `snapshots_project_commit_live_uq`) and returning it.
- `snapshots.upload_id` is NULL for GitHub snapshots: audit any join from snapshots to uploads (ingest, reports, source deletion; not verified).
- `projects.default_branch` was renamed to `main_branch` by 0006 and is re-added here as a separate nullable column (contract 3).
- Source deletion must also delete `snapshots.history_object_key` objects.
- No env vars, npm deps, queues, worker scopes, routes, shared exports, menu links or CI jobs in this part (a3/a4/a6).
- Live files read: migrations 0001, 0002, 0006, 0007, 0009, 0012, 0014, 0015; docs/test-run/CONTRACT-CHANGES.md.
