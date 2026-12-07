# D-2026-05: Database access and tenant isolation (RLS)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-05
Date: 2026-11-30
Decision:
  1. No ORM. The API uses the `pg` driver with hand-written SQL. Migrations are plain SQL files
     (apps/api/db/migrations/NNNN_name.sql, 4-digit prefix, applied in order by apps/api/db/migrate.ts).
  2. Tenant isolation is enforced by PostgreSQL row-level security (RLS), not only by application
     code. Every tenant table has org_id uuid NOT NULL, ENABLE ROW LEVEL SECURITY and
     FORCE ROW LEVEL SECURITY, with policies that compare org_id to
     current_setting('app.current_org_id', true)::uuid.
  3. The API sets the context per transaction: set_config('app.current_org_id', $1, true) and
     set_config('app.current_user_id', $2, true). The third argument (true) makes the setting
     transaction-local, so it cannot leak to the next request on a pooled connection.
     DbService.withTenant() does BEGIN, set both settings, run the callback, COMMIT (or ROLLBACK).
     If no context is set, current_setting(..., true) returns NULL, so no rows are visible and
     writes are rejected (fail closed).
  4. Pre-tenant flows (signup, login, session lookup) have no org context yet. They go through
     five SECURITY DEFINER functions: auth_create_account, auth_get_user_by_email,
     auth_create_session, auth_get_session, auth_revoke_session. Each has
     set search_path = pg_catalog, public, is owned by audit_migrator, has EXECUTE revoked from
     PUBLIC and granted to audit_app only. The users table is global and audit_app has no direct
     access to it; these functions are the only door.
  5. Two database roles. audit_migrator runs migrations and OWNS all tables, functions and
     policies. audit_app is what the API connects as: not superuser, not BYPASSRLS, never an owner.
  6. audit_log is append-only: audit_app gets INSERT and SELECT (via RLS) but no UPDATE or DELETE.
Options considered:
  - ORM (Prisma, TypeORM, Drizzle): faster to start, but each adds a layer between us and the
    RLS settings, and a pooled-connection ORM makes "set the setting on the same connection as
    the query" easy to get wrong. With a small schema, plain SQL is manageable. Revisit if the
    schema grows past what one person can keep in their head.
  - App-layer filtering only (WHERE org_id = ...): one forgotten WHERE clause leaks data across
    tenants. RLS makes the database refuse, so a bug in a query is not a data leak.
  - Separate database or schema per tenant: strongest isolation, but migrations and pooling cost
    grow with tenant count; too heavy for Phase 1.
  - Session-level set_config (is_local = false): rejected, it persists on the pooled connection
    and can leak into another tenant's request.
  - Letting audit_app read users directly with a policy: rejected, login must look up a user
    before any org is known, which would need a permissive policy. Functions expose only what each
    flow needs.
Why FORCE ROW LEVEL SECURITY:
  - By default the table owner bypasses RLS. FORCE applies the policies to the owner as well, so
    a mistake in which role connects (for example someone points the API at audit_migrator) still
    gets filtered. It is a second lock, not the only one.
  - Note: FORCE does not affect superusers or roles with BYPASSRLS. The app role must have
    neither, and the tests check that.
Why the app role never owns tables:
  - An owner can ALTER the table, DISABLE ROW LEVEL SECURITY, drop policies or grant itself more.
    If the API role owned tables, a SQL injection bug could turn off isolation. With audit_app
    as a plain grantee, injection is limited to what the policies and grants allow.
  - SECURITY DEFINER functions run with the owner's rights, so they are the highest-risk objects.
    Mitigations: fixed search_path (blocks search-path hijack), schema-qualified names where
    possible, parameters only (no dynamic SQL), EXECUTE only for audit_app, minimal return columns.
Evidence (links to docs/spikes/reports):
  - docs/05-security-architecture-and-threat-model.md (tenant isolation, SQL injection)
  - docs/06 database schema (tenant tables, org_id on every tenant table)
  - docs/14-phase1-solo-build-plan.md section 4, Sprint 1
  - docs/decisions/D-2026-01-stack.md (PostgreSQL 16 with RLS)
  - infra/postgres/init/00-roles.sql (role creation)
  - Spike results: none yet. Nothing has been run (see docs/sprint-1-status.md).
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Every new tenant table needs org_id, ENABLE + FORCE RLS, a policy and a row in the
    tenant-isolation test matrix. A migration without these must fail review.
  - Every query on tenant data must run inside DbService.withTenant(). withoutTenant() is only
    for the auth_* functions.
  - Pooled connections: one transaction per request keeps context scoping simple, but means a
    long-running request holds a connection. Revisit in Sprint 3 with the job queue.
  - Pooled-connection pitfall: never call set_config with is_local = false.
  - Member emails for GET /v1/org need functions in migration 0005 because audit_app cannot read
    users directly.
  - Hand-written SQL means no generated types. Row types are written by hand next to the query.
  - Update Doc 06 and Doc 07 if the function signatures change.
Review date: 2027-01-15 (after Sprint 1 tests have actually been run)
```
