# Integration note: 7a-sso-rbac (Phase 7: OIDC SSO, enforced MFA, custom roles)

Staged under `phase37/`; build only, nothing was run. Behaviour is documented in `docs/sso.md`. No feature flag: SSO, the MFA rule and custom roles are per-organisation opt-ins that are OFF until an owner configures them (no env flag was in the brief; see open question 1).

## Files to copy (same path without `phase37/`)
- `apps/api/src/sso/**` (service, controllers, modules, specs)
- `apps/api/src/rbac/**` (service, guard, controller, module, specs, `test-support.ts`)
- `apps/api/db/migrations/0031_sso_mfa_rbac.sql`
- `packages/shared/src/sso.ts`, `packages/shared/src/rbac.ts`
- `docs/sso.md`

## Shared barrel (`packages/shared/src/index.ts`)
Add `export * from './sso';` and `export * from './rbac';`. Names to check for clashes: `PermissionId`, `PermissionDef`, `BaseRole`, `PERMISSION_CATALOGUE`, `ALL_PERMISSION_IDS`, `DEFAULT_MEMBER_PERMISSIONS`, `effectivePermissions`, `validateRoleGrant`, `canModifyRole`, `checkMemberChange`, `OrgRoleDto`, `RbacMemberDto`, `MyPermissionsResponse`, `RBAC_ERROR_CODES`, `OIDC_SCOPES`, `ID_TOKEN_ALGS`, `SSO_FAILURES`, `SsoFailureCode`, `SsoConfigDto`, `MfaPolicyDto`, `MfaPolicyOutcome`, `decideLoginMfa`, `sessionMfaOutcome`, `amrShowsMfa`, `normalizeDomain`, `emailDomain`, `domainAllowed`, `safeReturnTo`, `MfaEnrol*`. (Live `MemberDto`/`MembersResponse` in settings-api are different names; no clash found.)

## Nest modules (`app.module.ts`)
Import ALL THREE: `SsoModule` (`./sso/sso.module`), `RbacModule` (`./rbac/rbac.module`), `SsoAdminModule` (`./sso/sso-admin.module`). Dependency graph (no cycle): `RbacModule -> SsoModule`, `SsoAdminModule -> {SsoModule, RbacModule}`. `SsoModule` imports the live `MfaModule`, `AuthModule`, `DbModule`. Any other module that uses `@UseGuards(SessionGuard, PermissionGuard)` must import `RbacModule` (it exports `RbacService`, `PermissionGuard`, `SsoModule`).

## Hub edits (not mine; exact)
1. **`auth/auth.service.ts` `login()`**: after `await this.throttle.reset(key);` and BEFORE `if (user.mfa_enabled)`, add
   `const gate = await this.loginGate.afterPasswordVerified(user.user_id, user.org_id); if (gate.action === 'enrol_required') return { status: 'mfa_enrolment_required', enrolToken: gate.enrolToken };`
   where `loginGate` is `MfaEnforcementService`. It throws 403 `sso_required` when the org enforces SSO (no password fallback, owners included). It must stay AFTER the password check (enumeration). Extend `LoginResult` with `{ status: 'mfa_enrolment_required'; enrolToken: string }`.
   Module cycle: `SsoModule` imports `AuthModule`, so `AuthModule` needs `forwardRef(() => SsoModule)` in `imports` and `AuthService` needs `@Inject(forwardRef(() => MfaEnforcementService))`. If the integrator prefers no forwardRef, define a `LOGIN_GATE` injection token in `auth/` with `@Optional()` and provide it from a small `@Global()` module; the method contract above stays the same.
2. **`auth/auth.controller.ts` `login()`**: add a branch for `mfa_enrolment_required` returning `{ status, enrolToken }` with `Cache-Control: no-store`, no cookie.
3. **`packages/shared/src/auth.ts`** login response schema: add the `mfa_enrolment_required` branch (`MfaEnrolmentRequiredResponse` type is in `sso.ts`).
4. **`auth/session.guard.ts`** (recommended, same forwardRef note): after the session row is accepted call `await this.enforcement.assertSessionAllowed(req.authUser)`. Without this, `PermissionGuard` routes honour "grace expired, no two-factor" but unmigrated routes do not, so a blocked member's existing session keeps working there until it expires (default 7 days). The enrolment routes (`/auth/mfa/*`, `/me`) must stay reachable: pass them through (they use `SessionGuard` only today, so give the check a skip for those handlers or keep the check in `PermissionGuard` only and accept the gap; decision needed).
5. **Migrate existing routes to permissions.** Custom roles are enforced only behind `@RequirePermission`. Suggested mapping: org policy/retention/feature opt-ins -> `policy.manage`; activity log view/export -> `audit_log.read` / `audit_log.export`; GitHub connect/disconnect -> `integrations.manage`; project create/archive/upload -> `projects.write`; start/cancel audit -> `audits.run`; finding acknowledge/suppress -> `findings.triage`; reports -> `reports.read` / `reports.export`; every current `@Roles('owner')` route -> a permission that is NOT in `DEFAULT_MEMBER_PERMISSIONS` (or an owner-only one), otherwise members would newly pass it. Until done, a narrow custom role does not restrict unmigrated routes (stated in docs/sso.md).
6. **`common/http-exception.filter.ts`**: no change needed (4xx bodies carrying `code` matching `^[a-z][a-z0-9_]{1,63}$` already pass through). New codes: `owner_required`, `cannot_grant_unheld`, `target_more_powerful`, `last_owner`, `role_in_use`, `role_name_taken`, `role_not_found`, `member_not_found`, `unknown_permission`, `owner_only_permission`, `sso_required`, `mfa_enrolment_required`, `enrol_first`, `verify_first`, `client_secret_required`, `discovery_failed`, `already_enrolled`, `rate_limited`.
7. **`main.ts`**: confirm `app.set('trust proxy', ...)` for the real deployment. The SSO start/callback limiters and the audit rows key on `req.ip`; behind a proxy without it every client shares one IP and the limit of 20 starts per minute would lock everyone out. No new body-parser limits (all new JSON bodies are small).
8. **`.env.example` / `env.schema.ts`**: see Env.

## Env (`env.schema.ts`, `.env.example`)
| Name | Rule | Fake example | Default |
|---|---|---|---|
| `SSO_ENCRYPTION_KEY` | optional at boot; required (32 random bytes, base64) before any org saves SSO config; the code throws a clear error naming this variable otherwise | `AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=` (fake) | unset |
| `API_PUBLIC_URL` | optional url, no trailing slash; required for the SSO settings page (redirect URI = this + `/v1/auth/sso/callback`). Reuse if another builder already added it | `https://api.example.test` | unset |
Already present and reused: `MFA_ENCRYPTION_KEY` (login challenge and enrol-token signing key, AES key for TOTP), `WEB_ORIGIN`, `COOKIE_SECURE`, `NODE_ENV`. Recommend schema rule: in production, `SSO_ENCRYPTION_KEY` must differ from `MFA_ENCRYPTION_KEY`.

## npm deps
None added (`node:crypto`, `node:dns`, `node:https`, `node:net`, `pg`, `zod`, `@nestjs/*`). TODO(pin on first install): evaluate `jose` (exact version) to replace `sso/jwt-verify.ts`; confirm `https.request` `lookup` option semantics for the Node in `.nvmrc` (`sso/http-client.ts`).

## Migration 0031 (mine only)
Tables: `org_roles`, `org_sso_config`, `org_sso_identities`, `sso_login_states`, `org_mfa_policy`; alters `org_members` (adds `custom_role_id`, composite FK to `org_roles`, CHECK member-only). All RLS ENABLE+FORCE, tenant policies with USING and WITH CHECK, `migrator_all`; `sso_login_states` has no `audit_app` grants (definer functions only). Eight SECURITY DEFINER functions (fixed search_path, PUBLIC revoked, `audit_app` granted): `sso_org_by_slug`, `sso_login_config`, `sso_state_create`, `sso_state_consume`, `sso_audit` (allow-listed actions), `sso_complete_login`, `sso_link_for_verification`, `auth_login_policy`. Two triggers on `org_members`: last-owner guard (all roles, definer, locks owner rows) and owner-grant guard (app role only, needs an owner as `app.current_user_id`).
Ordering: needs 0002, 0003, 0004, 0005, 0013. No other builder owns `org_members`, but confirm no other 00xx migration alters it.
**Review points / risks for the integrator**
- Test seeds and `tests/rls` fixtures that insert `org_members` rows with role `owner` AS `audit_app` will now fail (`owner_required`) unless `app.current_user_id` is an owner of that org; seeds that run as `audit_migrator` are unaffected.
- Deleting or demoting the only owner row directly (outside an org cascade) now fails (`last_owner`), including in teardown scripts and the account/org deletion flow: an account deletion that must remove a sole owner has to delete the organisation first.
- Add the five new tables to the RLS isolation matrix; `org_roles`, `org_sso_config`, `org_sso_identities`, `org_mfa_policy` are tenant-isolated, `sso_login_states` must be unreadable by `audit_app`.
- `apps/api/src/rbac/migration-0031.spec.ts` reads the SQL file by relative path (`../../db/migrations`): keep the migration at that location.

## Routes and route order
Public (no session, no CSRF cookie; GET navigations or token-authenticated): `GET /v1/auth/sso/start`, `GET /v1/auth/sso/callback`, `POST /v1/auth/mfa-enrol/start`, `POST /v1/auth/mfa-enrol/verify`. The enrolment POSTs still pass the global CsrfGuard (web calls `GET /auth/csrf` first like any POST).
Session + `PermissionGuard`: `GET|PUT|DELETE /v1/sso/config`, `POST /v1/sso/config/verify-start`, `POST /v1/sso/config/enforce` (permission `sso.enforce`, owner-only, service re-checks live role), `GET|PUT /v1/mfa-policy`, `GET /v1/rbac/me|permissions|roles|members`, `POST /v1/rbac/roles`, `PUT|DELETE /v1/rbac/roles/:id`, `PUT /v1/rbac/members/:userId/role`, `DELETE /v1/rbac/members/:userId`.
No clash with `auth/mfa/*` (distinct first segment `mfa-enrol`), `auth/csrf|signup|login|logout`, `org`, `me`. Cookies: `audit_sso_bind` (HttpOnly, SameSite=Lax, path `/v1/auth/sso`, 10 min) is set by the API origin, so start and callback must both be served by the same API host the browser reaches.

## Worker / queue / token scope / runner registrations
None.

## Web (another builder; I own no web files). Menu links and pages needed
- Settings, Security: "Single sign-on" and "Two-factor rules"; Settings: "Members and roles" (custom role editor, permission list with plain-language labels and descriptions from `GET /rbac/permissions`).
- Login page: "Sign in with SSO" (asks for the organisation slug, navigates the browser to `/v1/auth/sso/start?org=`), maps `?sso_error=<code>` to `SSO_FAILURES[code]`, and handles login response `mfa_enrolment_required`.
- New pages: `/login/mfa` (reads `#challenge=`, then `POST /auth/mfa/login`), `/login/mfa-enrol` (reads `#token=`, calls `POST /auth/mfa-enrol/start` then `/verify`, shows recovery codes once). Clear the fragment from the address bar immediately after reading it (`history.replaceState`).
- Global handler: any 403 with code `mfa_enrolment_required` goes to the enrolment screen.
- Each page starts with "What is this page?"; honest empty states; UI states "SSO only turns off password sign-in for everyone, including owners"; text-only rendering (role names are user text).
- Hide buttons from `GET /rbac/me` only as a hint; the server re-checks.

## CI jobs
`pnpm --filter api test` picks up the new `*.spec.ts` automatically (jest, ts-jest). The shared barrel needs no new vitest file (pure-rule tests live in `apps/api/src/rbac/rbac-rules.spec.ts` and `apps/api/src/sso/sso-policy.spec.ts` and import `@audit/shared`). The DB job must apply 0031. Add behavioural SQL tests (not written: need live Postgres): `sso_complete_login` takeover cases, last-owner trigger under concurrency, owner-grant trigger, `sso_state_consume` single use.

## IMPLEMENTED_MODULES / MODULE_CHECKS
No additions (not an audit module).

## Gate / flag behaviour
No FEATURE_* flag. Everything is off per organisation until an owner configures it; password sign-in is only disabled after a recorded successful test sign-in (schema CHECK). Enforcing requires the live owner role in the transaction. Nothing here runs customer code, calls an LLM, or writes to GitHub.

## Legally sensitive
SSO ingests employee names and work emails from the customer's IdP (privacy notice, DPA data-flow); JIT creates accounts for people who have not accepted terms (first-sign-in acceptance screen needed); enforcing SSO or two-factor changes employee obligations (audited); lock-out recovery needs a support action that must be logged (7d support access); the IdP as a sub-processor/customer system must appear in the data-flow description.

## Assumptions about live code (verify on integration)
- `MfaService.enrollStart/enrollVerify/status` signatures as read; `enrollVerify` throws `BadRequestException` or `UnauthorizedException` on a wrong code and refuses (any error) once two-factor is enabled. `mfa-enrol.controller.ts` counts only those two exception types toward its limiter.
- `AuthModule` exports `AuthService` (used by `MfaModule` today) and provides `SessionGuard`'s dependency `DbService` via `DbModule`.
- `users.mfa_enabled` is kept in sync by `auth_mfa_enable` and cleared on disable (0013 comment says it mirrors the flag).
- `organizations.deleted_at` exists (0002).
- `ConfigService` is global.

## Open questions
1. Add `FEATURE_SSO_ENABLED` as a platform-level kill switch? (Not in the contract; per-org config is the only gate today.)
2. Printable one-time break-glass code per owner for SSO-only lock-out, instead of operator database action?
3. Move the in-memory SSO/enrolment rate limiters to Redis with the password throttle.
4. Terms acceptance for JIT-created accounts: who owns the screen?
5. Should removal of SSO give JIT-created (passwordless) members a way in (password reset flow does not exist yet)?
6. Entra ID and some IdPs omit `email_verified`: such tenants are refused by design; add an owner-controlled "trust this IdP's email" switch, or document the claim configuration?
7. Org discovery from an email domain on the login page (currently slug only) is deliberately absent.
