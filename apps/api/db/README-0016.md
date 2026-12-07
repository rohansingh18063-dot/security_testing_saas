# Migration 0016: GitHub integration

Adds (all under RLS, `ENABLE` + `FORCE`, `USING` + `WITH CHECK` on `app.current_org_id`, plus `migrator_all`):

| Object | What |
|---|---|
| `github_installations` | One row per org and GitHub App installation. Account, repository selection and the permission levels GitHub reported. No token or key. `UNIQUE (org_id, installation_id)`. App role: SELECT, INSERT, UPDATE, DELETE (unlink = DELETE). |
| `github_repos` | Repos visible through an installation. `UNIQUE (org_id, github_repo_id)`, cascades from the installation. Same grants. |
| `projects` + 3 columns | `github_repo_row_id` (FK, SET NULL), `auto_sync` (default false, only allowed when `source_type = 'github'`), `default_branch` (see below). Same-org trigger on the repo reference. |
| `snapshots` + 4 columns | `commit_sha` (40 hex), `branch`, `history_object_key`, `history_commit_count`. `upload_id` becomes nullable; a CHECK requires an upload or a commit. Unique live snapshot per (project, commit) for idempotent ingest. Still no UPDATE except `object_deleted_at` (0012). |
| `github_webhook_deliveries` | Delivery GUIDs only. No `org_id`, no privileges and no policy for `audit_app`. |
| `github_webhook_seen(text) -> boolean` | SECURITY DEFINER. Inserts the id; true when new. |
| `github_webhook_find_org(bigint) -> (org_id, installation_row_id)` | SECURITY DEFINER, read-only, ids only. Returns every org that linked the installation. |
| `github_webhook_purge(int) -> int` | SECURITY DEFINER housekeeping (min 7 days). Optional. |

All functions: fixed `search_path = pg_catalog, public`, EXECUTE revoked from PUBLIC, granted to `audit_app`.

## Things to know

- 0006 renamed the old `projects.default_branch` to `main_branch`. The contract asks for a new `default_branch`, so both columns now exist. Treat `default_branch` as the branch Sync uses by default.
- Code that assumes `snapshots.upload_id` is non-null (ZIP ingest, retention, source deletion) must tolerate NULL for GitHub snapshots.
- Source deletion must also delete the `history_object_key` object (the bundle is source code plus history).
- Call `github_webhook_seen` only after the HMAC is verified, otherwise unauthenticated callers can fill the table.
- Re-running the file is safe (IF NOT EXISTS, DROP ... IF EXISTS before constraints, policies, triggers).
- Run after 0015. Written only; not executed or tested by this workstream.
