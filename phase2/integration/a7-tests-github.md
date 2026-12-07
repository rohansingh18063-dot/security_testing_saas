# a7-tests-github: tenant-isolation tests for migration 0016

Owner part A, test slice. Test files only: no API, shared, env, queue or web changes.

## Files to copy into the live repo (verbatim, same relative path under tests/tenant-isolation/)
- `phase2/tests/tenant-isolation/setup/github-seed.ts`
- `phase2/tests/tenant-isolation/github-matrix.test.ts`
- `phase2/tests/tenant-isolation/github-catalog.test.ts`
- `phase2/tests/tenant-isolation/github-cross-tenant.test.ts`
- `phase2/tests/tenant-isolation/README-phase2.md` (guidance; merge the relevant lines into the live README.md, do not need to keep)

## Edits to live files (integrator)
- `tests/tenant-isolation/catalog.test.ts`: add `github_installations`, `github_repos` to the `expected` guard list of the first test. Details in README-phase2.md.
- `tests/tenant-isolation/matrix.test.ts`: optional (rows in README-phase2.md); otherwise `github-matrix.test.ts` stands alone.
- No change to `vitest.config.ts` (`*.test.ts` include), `package.json`, `setup/db.ts`.

## Shared barrel, Nest modules, env vars, npm deps, runners, queues, worker-token scopes, web menu, CI, IMPLEMENTED_MODULES, main.ts, route order
None for this slice.
CI: the existing tenant-isolation job must run migrations 0001-0016 before these files (0015 is the retention migration, 0016 GitHub).

## Depends on (must exist in migration 0016 / owner a2-db-github)
Tables github_installations, github_repos, github_webhook_deliveries; projects.github_repo_row_id, auto_sync, default_branch; snapshots.commit_sha (40-hex CHECK), branch, history_object_key, history_commit_count; functions github_webhook_seen(p_delivery_id text) returns boolean and github_webhook_find_org(p_installation_id bigint) returns table(org_id uuid, installation_row_id uuid), SECURITY DEFINER owned by audit_migrator, search_path starting pg_catalog, REVOKE FROM PUBLIC, GRANT EXECUTE to audit_app. Full assumption list at the end of README-phase2.md.

## Tests deliberately fail if 0016 lacks
- a BEFORE INSERT parent-visibility trigger on github_repos;
- a same-org guard for projects.github_repo_row_id;
- webhook table privileges revoked from audit_app AND PUBLIC;
- unchanged snapshots grants (only object_deleted_at updatable).

## Concern for the a3 API owner (not asserted here)
Contract says installation_id is unique per org, not globally. A global unique or an ownership proof in the callback (signed state bound to user and org) is the only thing stopping org B from linking an installation id that belongs to org A's GitHub account; the callback must also verify via the GitHub API that the installing user can access the installation. github_webhook_find_org then returns one org only if installation ids are globally unique: confirm which rule 0016 uses.

## Live files read and relied on
tests/tenant-isolation/{matrix.test.ts, catalog.test.ts, functions.test.ts, vitest.config.ts, setup/db.ts, setup/findings-seed.ts}, apps/api/db/migrations/{0006_projects_uploads.sql, 0015_retention_sweep.sql}, docs/test-run/CONTRACT-CHANGES.md.
