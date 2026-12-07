# Sprint 1 status

Date: 2026-11-30. Scope: docs/14-phase1-solo-build-plan.md, Sprint 1 (weeks 3-4).

**Honest summary: Sprint 1 code and SQL are written. Nothing has been run.** No install, no build, no typecheck, no migration, no test, no container. Every "built" below means "files exist and were read back", not "works". The owner asked for build only.

Sprint 1 row of docs/14: "DB schema subset from Doc 06, RLS policies, tenant-isolation test matrix in CI, signup/login (Argon2id), sessions, base layout from the mockups."
Done when: "Two test orgs provably cannot read each other's rows; login works end to end."

Doc 12 acceptance items touched (docs/14 section 5): only the first, "Tenant-isolation matrix ... green in CI" (the isolation half; the ZIP half is Sprint 2). The "UI shows only backend data" item is touched in part by the base layout.

Paths are relative to c:\saas_TESTING. Where another part's exact file name was not confirmed when this was written, it says "see".

## Items

| # | Sprint 1 item | Built (files) | Verified by running? | What to run first when the owner allows testing |
|---|---|---|---|---|
| 1 | DB schema subset from Doc 06 (users, organizations, org_members, sessions, projects minimal, audit_log) | apps/api/db/migrations/0001_roles_and_extensions.sql, 0002_core_tables.sql, 0003_rls_policies.sql, 0004_auth_functions.sql, 0005_directory_functions.sql; apps/api/db/README.md; infra/postgres/init/00-roles.sql | No - nothing has been run yet | `pnpm install`, then `docker compose -f infra/docker-compose.yml --env-file .env up -d postgres` (or scripts\dev-up.ps1), then `pnpm --filter @audit/api migrate` |
| 2 | Migration runner (ordered, as audit_migrator) | apps/api/db/migrate.ts; script "migrate" in apps/api/package.json (tsx db/migrate.ts) | No - nothing has been run yet | `pnpm --filter @audit/api migrate` (needs DATABASE_MIGRATION_URL in .env, copied from .env.example); run it twice to check it is idempotent |
| 3 | RLS policies (ENABLE + FORCE, org_id policies, fail closed with no context) | apps/api/db/migrations (see items 1 and 4); decision D-2026-05 | No - nothing has been run yet | After migrate: in psql as audit_app, `select count(*) from projects;` must return 0 with no context set. Then the tenant-isolation tests (item 6) |
| 4 | SECURITY DEFINER auth functions (auth_create_account, auth_get_user_by_email, auth_create_session, auth_get_session, auth_revoke_session) and grants | apps/api/db/migrations/0004_auth_functions.sql (the five auth_* functions) and 0005_directory_functions.sql (auth_get_user_public, org_member_directory); contract in D-2026-05 | No - nothing has been run yet | After migrate: as audit_app, `select * from auth_get_user_by_email('nobody@example.test');` returns 0 rows; `select * from users;` must be denied (permission error) |
| 5 | Roles: audit_app not superuser, not BYPASSRLS, owns nothing | infra/postgres/init/00-roles.sql | No - nothing has been run yet | `docker compose -f infra/docker-compose.yml down -v` then up (init scripts run only on an empty volume); in psql: `select rolname, rolsuper, rolbypassrls from pg_roles where rolname like 'audit_%';` and `select tablename, tableowner from pg_tables where schemaname='public';` |
| 6 | Tenant-isolation test matrix ("two test orgs cannot read each other's rows") | tests/tenant-isolation (matrix.test.ts, catalog.test.ts, functions.test.ts, setup/db.ts, vitest.config.ts, README.md; standalone folder, not a workspace member); unit spec apps/api/src/db/db.service.spec.ts | No - nothing has been run yet | With Postgres up and migrations applied: `pnpm --dir tests/tenant-isolation install --ignore-workspace`, then `pnpm --dir tests/tenant-isolation test` (see its README for env vars). `pnpm --filter @audit/api test` runs only the mocked unit specs |
| 7 | Tenant-isolation job in CI | .github/workflows/ci.yml, job "tenant-isolation" | No - nothing has been run yet. The job is real now: Postgres 16 service, 00-roles.sql, `tsx db/migrate.ts`, then the isolation tests via `--dir tests/tenant-isolation` | First CI run will fail at `pnpm install --frozen-lockfile` until pnpm-lock.yaml (and the isolation folder's own lockfile) is committed |
| 8 | DbService withTenant / withoutTenant | apps/api/src/db/db.service.ts, db.module.ts, db.types.ts, db.service.spec.ts | No - nothing has been run yet | `pnpm --filter @audit/api typecheck` then `pnpm --filter @audit/api test` |
| 9 | Signup (creates user, org, owner membership, audit row) | apps/api/src/auth/auth.controller.ts, auth.service.ts; shared schemas in packages/shared/src/auth.ts | No - nothing has been run yet | Start API (`pnpm --filter @audit/api dev`), then `curl -i http://localhost:4000/v1/auth/csrf`, then POST /v1/auth/signup with the csrf cookie and x-csrf-token header |
| 10 | Login with Argon2id; same generic error for unknown email and wrong password | apps/api/src/auth/auth.service.ts (argon2id, 19456 KiB, 2 iterations, parallelism 1) | No - nothing has been run yet | POST /v1/auth/login with a wrong password and with an unknown email; compare bodies (identical) and rough timings (similar) |
| 11 | Sessions (opaque token, SHA-256 stored, 7-day expiry, logout revokes) | apps/api/src/auth/cookies.ts, session.guard.ts, auth.controller.ts | No - nothing has been run yet | After login: GET /v1/me with the audit_session cookie returns 200; POST /v1/auth/logout; GET /v1/me again returns 401 |
| 12 | CSRF double-submit | apps/api/src/auth/csrf.guard.ts | No - nothing has been run yet | POST /v1/auth/logout without x-csrf-token must be rejected; with the matching header it succeeds |
| 13 | Roles (owner / member) guard | apps/api/src/auth/roles.guard.ts, roles.decorator.ts | No - nothing has been run yet | Unit tests in apps/api (`pnpm --filter @audit/api test`) |
| 14 | In-memory login throttle | apps/api/src/auth/login-throttle.ts | No - nothing has been run yet | Send repeated failed logins; confirm lockout response, and that a restart clears it |
| 15 | GET /v1/me and GET /v1/org | apps/api/src/orgs/orgs.controller.ts, orgs.service.ts, orgs.dto.ts, orgs.module.ts (+ specs) | No - nothing has been run yet | With a session: GET /v1/me and GET /v1/org; with a second org's session, confirm each sees only its own org |
| 16 | Error format {error:{code,message,request_id}}, no stack traces | apps/api/src/common/all-exceptions.filter.ts, http-exception.filter.ts, request-id.middleware.ts | No - nothing has been run yet | Trigger a 401 and a 500; confirm the shape and no stack trace |
| 17 | Env additions (WEB_ORIGIN, COOKIE_SECURE, SESSION_TTL_DAYS, DATABASE_MIGRATION_URL) | apps/api/src/config/env.schema.ts, .env.example | No - nothing has been run yet | Start the API with a bad value (for example SESSION_TTL_DAYS=0); it must refuse to boot and name the variable only |
| 18 | Shared auth schemas, built as dual ESM + CJS | packages/shared/src/auth.ts, package.json, tsup.config.ts; D-2026-07 | No - nothing has been run yet | `pnpm --filter @audit/shared build`; check dist contains index.js, index.cjs, index.d.ts, index.d.cts; `pnpm --filter @audit/shared test` |
| 19 | Base layout from the mockups, login and signup pages | apps/web/src: middleware.ts (nonce CSP + session-cookie redirect), app/login, app/signup, components/AppShell, Sidebar, PageHeader, Breadcrumb, UserMenu, ModuleTheme, auth/*, placeholder module pages (projects, audits/new, security, performance, architecture, findings, fixes, reports, history, integrations, settings); eslint.config.mjs. Pages are empty states only | No - nothing has been run yet | `pnpm --filter @audit/web typecheck`, then `pnpm --filter @audit/web dev` and open http://localhost:3000 |
| 20 | Web talks to the API with credentials:'include' and the CSRF header | apps/web/src/lib/api-client.ts, auth-api.ts, session.ts | No - nothing has been run yet | In the browser: sign up, reload (still signed in), log out; check cookies audit_session (HttpOnly) and audit_csrf in dev tools |
| 21 | Decision records and this status file | docs/decisions/D-2026-05-db-access-rls.md, D-2026-06-auth-sessions.md, D-2026-07-shared-package-build.md, docs/sprint-1-status.md, docs/known-unknowns.md | Not applicable (documents); content not yet reviewed by the owner | Owner reads and confirms or changes each decision |
| 22 | Whole-repo checks | root package.json scripts | No - nothing has been run yet | `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` |

## Suggested first-run order

Run these in order and stop at the first failure; each step assumes the one before it.

1. `pnpm install` (creates pnpm-lock.yaml; commit it, then CI's `--frozen-lockfile` can pass)
2. `pnpm --filter @audit/shared build`
3. `copy .env.example .env` (PowerShell) and keep the fake dev values for local use only
4. `docker compose -f infra/docker-compose.yml --env-file .env up -d` (or scripts\dev-up.ps1)
5. `pnpm --filter @audit/api migrate`
6. `pnpm typecheck`
7. `pnpm --filter @audit/api test` (includes the tenant-isolation tests once they exist)
8. `pnpm --filter @audit/api dev` and the curl checks in items 9 to 12

## Known gaps and risks

- No test run yet. Every claim of "works" is unproven. Expect typos, wrong imports and SQL errors on first run; the status table is a checklist, not a result.
- Member emails: audit_app cannot read users, so listing org members with emails needs the functions requested in apps/api/db/REQUESTED_FUNCTIONS.md (auth_get_user_public, org_member_directory) in migration 0005. Migration 0005 now defines both, but OrgsService.getOrg does not call org_member_directory yet: GET /v1/org still returns only the caller's own email (others null). Wire it in and update orgs.service.spec.ts.
- The tenant-isolation CI job is written but has never run, so the "Done when" proof is unproven until it goes green.
- Existing dev Postgres volumes must be recreated: 00-roles.sql (new CREATE ON DATABASE grant for pgcrypto) only runs on an empty volume.
- A password under 12 characters is rejected by LoginRequestSchema with 400 (same as other bad input); fine for new accounts, but would lock out any account created with a shorter password by another route.
- Every non-GET API route needs the CSRF header (global guard), including future routes and any non-browser client.
- CI lint (`pnpm -r --if-present run lint`) only covers packages that define a lint script; apps/api has none.
- Login throttle is in-memory: resets on restart, per process, not safe with more than one API instance. Redis version planned for Sprint 12.
- MFA (TOTP) not built. Planned Sprint 12 or first week of Phase 2.
- Email verification not built. Anyone can sign up with any address; signup also reveals whether an email is registered (409).
- Password reset not built.
- Session idle timeout (30 minutes) not built; only the 7-day absolute expiry applies. No session list or "log out everywhere" screen.
- No breached-password check. The web app now has CSP middleware, an ESLint config and placeholder pages for every sidebar link (empty states, no data).
- Lockfiles and image digests do not exist; versions marked TODO in the repo are from memory (docs/known-unknowns.md).
- Decisions D-2026-05, 06 and 07 are proposals; the owner has not confirmed them. Open Sprint 0 decisions (API TypeScript setup, shared build approach) are recorded in D-2026-07.
- SECURITY DEFINER functions run with owner rights and are the highest-risk SQL. They need a focused read before the alpha, and a test that audit_app cannot call anything else with elevated rights.
- Sprint numbers in some API code comments differ from docs/14.
