# d1-db-suppressions-manifests (migration 0019)

File: `apps/api/db/migrations/0019_suppressions_manifests.sql` (copy from phase2 as-is; apply after 0016-0018).
Depends on live: 0002 (organizations, set up roles audit_app / audit_migrator), 0006 (projects, snapshots), 0010 (findings fingerprint = 64 hex).

## suppressions
Columns: id, org_id, project_id, scope ('finding'|'rule_in_path'), fingerprint, rule_id, path_glob, reason, expires_at, created_by, created_at.
- Shape CHECK: `finding` => fingerprint set, rule_id/path_glob NULL. `rule_in_path` => rule_id + path_glob + expires_at all set, fingerprint NULL.
- reason: trimmed length >= 10, max 2000. path_glob: 1-200 chars, no `..`, no backslash/control chars (API still validates the `*`/`**`-only grammar).
- Grants for audit_app: SELECT, INSERT, UPDATE(expires_at) only. No DELETE. "Revoke" = UPDATE expires_at to now() (or earlier).
- Trigger `suppressions_guard`: expires_at can only move EARLIER and never to NULL (a finding-scope suppression with NULL expiry can be given an expiry; nothing can be extended). API must not offer "extend"; create a new suppression instead.
- Trigger `suppressions_parent_check`: project must be visible and same org.
- `created_by` is a plain uuid (no FK to users; users is global). API sets it from the session.
- Status ('active'|'expired') is NOT stored: compute at read time as `expires_at IS NOT NULL AND expires_at <= now()` => expired.
- Indexes: (org_id, project_id, created_at DESC), (project_id, fingerprint), (project_id, rule_id).

## snapshot_manifests
Columns: snapshot_id (pk, fk snapshots), org_id, files_object_key, file_count, created_at. Append-only (SELECT, INSERT).
- CHECK: files_object_key starts with `tenants/<org_id>/` and has no `..`. Suggested key: `tenants/<org>/snapshots/<snapshotUuid>.files.json` in bucket `workspaces` (the writer, workstream D ingest hook, decides; format {path, sha256, size}[]).
- Trigger `snapshot_manifests_parent_check`: snapshot must be visible and same org.
- Existing snapshots (Phase 1, GitHub-less) have no manifest row: the diff API must answer "no file list recorded for this upload", never an empty diff.

## Other integration notes
- No shared barrel, env, npm, queue, scope, menu, CI changes come from this file.
- Retention (0015): snapshot deletion cascades to snapshot_manifests (the manifest object in S3 must be deleted by the retention worker together with the snapshot object; the retention sweep owner should add `files_object_key` to its object list).
- Migration is idempotent where practical (IF NOT EXISTS, DROP TRIGGER/POLICY IF EXISTS) and wrapped in one transaction.
