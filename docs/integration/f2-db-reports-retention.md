# f2-db-reports-retention (migration 0012)

Owner: db-reports-retention. File: `apps/api/db/migrations/0012_reports_retention.sql`. Not run or tested.

## What integrators must do
- Shared re-exports, Nest modules, env vars, npm deps, worker registrations, web links, CI: none.
- Migration order: 0012 needs 0007 (`audit_child_check_parent`, `org_policies`) and 0006 (`snapshots`, `uploads`). It does not depend on 0010/0011/0013/0014.
- Tenant-isolation tests: seed `reports` and `source_deletions` in two orgs (rule in db/README.md); add to `tests/tenant-isolation`.

## Contract points other parts must know
- `reports.expires_at` is NOT NULL: the API sets `now() + report_retention_days`. `manifest_hash` must be 64 lowercase hex. `sha256` is bytea(32). `created_by` has no FK.
- `reports` is SELECT/INSERT only for `audit_app`. Expired report rows cannot be deleted by the app role. The API filters on `expires_at > now()`; the sweeper should delete the S3 objects. Row removal needs a migrator-owned path (or leave the rows). Decide in integration.
- `source_deletions`: insert as `queued` (no error/finished_at). Worker result endpoint may update only `status`, `error`, `finished_at`; set `finished_at` for completed/failed and NULL it when requeueing a failed one. One active request per project: a 23505 on `source_deletions_one_active_idx` means "already queued", map to 409.
- On completed deletion the API must set `snapshots.object_deleted_at` and `uploads.object_deleted_at` (column-level UPDATE, set-once) for that project, using keys it read itself.
- `org_policies` new columns: `source_retention_days` integer >= 0 (default 30), `report_retention_days` integer >= 1 (default 90). Existing UPDATE grant covers them.
- `audit_log`: unchanged; index `(org_id, created_at DESC)` already exists (0002).
- `uploads` keeps its broad table-level UPDATE from 0006 (not narrowed here, it would break the upload flow).
- Assumption: PostgreSQL 16 as the rest (no 15+ only features used here).
