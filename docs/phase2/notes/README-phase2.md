# Phase 2 additions to tests/tenant-isolation (migration 0016, GitHub)

Written, never run. They need migrations 0001-0016 applied and the usual `DATABASE_URL` / `DATABASE_MIGRATION_URL`
(see the live README.md). Run one file at a time like the rest (`fileParallelism: false` already in the live config).

## New files (copy as-is into tests/tenant-isolation/)

| File | What it proves |
| --- | --- |
| `setup/github-seed.ts` | seeds one installation and one repo per org (as audit_migrator), random fake ids |
| `github-matrix.test.ts` | github_installations and github_repos x 4 operations x own/other/none/garbage context |
| `github-catalog.test.ts` | forced RLS and policy shape, parent trigger, webhook table has no privileges for audit_app or PUBLIC, both SECURITY DEFINER functions (signature, owner, pinned search_path, EXECUTE only for audit_app), new columns, snapshots still immutable |
| `github-cross-tenant.test.ts` | org B cannot read, change, claim or attach to A's rows; projects.github_repo_row_id cannot cross orgs; snapshots.commit_sha CHECK; github_webhook_seen true then false (and race); github_webhook_find_org |

The vitest `include: ['*.test.ts']` pattern already picks the new files up; `setup/` is not a test directory.

## Live files the integrator should extend (after the test run is finished)

1. `matrix.test.ts` (optional): instead of keeping `github-matrix.test.ts`, the two rows below can be pasted at the end of `TABLES`
   and the file deleted. The `own` values for UPDATE/DELETE are `'any'` because the 0016 contract does not fix them; set them to the
   real grants once 0016 exists. The repos row needs `GA` (the seeded installation row id of org A); add
   `GA = await seedGithub(A, 'a'); await seedGithub(B, 'b');` to `beforeAll` and import from `./setup/github-seed`.
   Note that the live matrix passes `$3` as the extra value and pads unused binds with a CTE; this README's rows use `$2`
   for the parent id, so change `$2` to `$3` when pasting (the live `exec` always sends `$2` = user id).

   ```ts
   { table: 'github_installations', key: 'org_id',
     select: 'select org_id as k from github_installations',
     insert: "insert into github_installations (org_id, installation_id, account_login, account_type, repository_selection, permissions) values ($1, floor(random() * 1e12)::bigint + 1, 'iso-insert', 'Organization', 'selected', '{}'::jsonb)",
     update: 'update github_installations set account_login = account_login where org_id = $1',
     delete: 'delete from github_installations where org_id = $1',
     own: { select: 'allowed', insert: 'allowed', update: 'any', delete: 'any' } },
   { table: 'github_repos', key: 'org_id',
     select: 'select org_id as k from github_repos',
     insert: "insert into github_repos (org_id, installation_row_id, github_repo_id, full_name, default_branch, private) values ($1, $3, floor(random() * 1e12)::bigint + 1, 'iso/insert-' || md5(random()::text), 'main', false)",
     update: 'update github_repos set default_branch = default_branch where org_id = $1',
     delete: 'delete from github_repos where org_id = $1',
     own: { select: 'allowed', insert: 'allowed', update: 'any', delete: 'any' },
     extra: () => GA.installationRowId },
   ```

2. `catalog.test.ts`:
   - add `'github_installations', 'github_repos'` to the `expected` guard list in the first test
     (the generic loop there already enforces forced RLS and a policy on them as soon as they have an `org_id` column);
   - add the same two names to the `describe.each([...])('%s', ...)` list of "forced RLS and an audit_app policy" only if
     0016 grants no DELETE on them; otherwise leave them out, because that block also asserts "no DELETE or TRUNCATE";
   - `github_webhook_deliveries` has no `org_id`, so the generic loop skips it; `github-catalog.test.ts` covers it.
3. `catalog.test.ts` "audit_findings has no UPDATE" style checks need nothing; the snapshots column-grant check
   (`['object_deleted_at']`) is already live and `github-catalog.test.ts` repeats it so 0016 cannot widen it silently.
4. `setup/db.ts` is NOT changed (seeding for GitHub lives in `setup/github-seed.ts`).

## Assumptions to confirm against the real 0016

- Column names exactly as in the workstream A contract (listed at the top of `setup/github-seed.ts`).
- `github_installations.account_type` accepts `'Organization'` and `'User'`; `repository_selection` accepts `'selected'` and `'all'`;
  `permissions` accepts `'{}'` (if 0016 adds a CHECK on its shape, change the inserts in `github-matrix.test.ts` and the cross-tenant file).
- Webhook table is named `github_webhook_deliveries` with a `delivery_id text` primary key; function argument names are
  `p_delivery_id` and `p_installation_id`; `github_webhook_find_org` returns `TABLE(org_id uuid, installation_row_id uuid)`.
- The functions are owned by `audit_migrator` (like the auth_* functions).
- `snapshots.commit_sha` CHECK is lowercase-only hex of length 40; uppercase hex is deliberately not asserted either way.
- A same-org trigger protects both `github_repos.installation_row_id` and `projects.github_repo_row_id`. If the second does not
  exist, the "org A cannot point a project at org B's repo row" test fails on purpose: add the guard to 0016.
