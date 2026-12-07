# Requested SQL functions (implemented in migration 0005)

Status: both functions are implemented in `migrations/0005_directory_functions.sql`. This file is kept as the
original request and the rules they follow.

Requested by the orgs module (apps/api/src/orgs). Both follow the Sprint 1 SECURITY DEFINER rules:
owned by audit_migrator, `set search_path = pg_catalog, public`, `REVOKE ALL ... FROM PUBLIC`,
`GRANT EXECUTE ... TO audit_app` only. audit_app has no direct access to `users`.

## auth_get_user_public (implemented in 0005)

```sql
auth_get_user_public(p_user_id uuid) returns table(user_id uuid, email text)
```

Returns the id and email of one user (no password hash). Used by `GET /v1/me`. Called via
`DbService.withoutTenant`. Returns zero rows for an unknown id.

## org_member_directory (implemented in 0005)

```sql
org_member_directory(p_org_id uuid) returns table(user_id uuid, email text, role text)
```

Returns every member of the organisation with their email and role. It checks that
`p_org_id = nullif(current_setting('app.current_org_id', true), '')::uuid` and returns zero rows otherwise,
so a caller can only list their own org. Called inside `withTenant`. `OrgsService.getOrg` uses it, so
`GET /v1/org` returns every member's email.
