# Fix: org-enforced MFA and permissions on legacy session routes (2026-12-07)

Problem: `docs/sso.md` limit. Only routes behind `PermissionGuard` answered `403 mfa_enrolment_required`; legacy routes (for example `GET /v1/projects`) kept serving an un-enrolled member's session, and `@Roles` routes ignored custom roles.

## Change
- `apps/api/src/auth/session.guard.ts`: SessionGuard now takes `(db, reflector)` and, for EVERY route that uses it (77 files reference it), after authenticating:
  1. runs the org two-factor policy (`auth_login_policy` + `sessionMfaOutcome`), 403 `{ code: 'mfa_enrolment_required' }` (same body as the new routes) when blocked; fails closed with 403 when there is no membership row;
  2. if the route declares `@RequirePermission`, loads the live effective permissions (same SQL/rule as `RbacService.permissionsFor`) and refuses with 403 `Insufficient permission`.
- Exempt from the two-factor check: routes marked `@AllowWithoutMfaEnrolment` (now also `GET /auth/mfa/status`, `POST /auth/mfa/enroll/start`, `POST /auth/mfa/enroll/verify`, `GET /rbac/me`, existing sso/rbac ones) and `GET /v1/me` (by path; orgs controller is outside this key). Logout and `/auth/mfa-enrol/*` do not use SessionGuard.
- New `auth/permission-metadata.ts` holds the decorators/keys (re-exported from `rbac/permission.guard.ts` and `auth/index.ts`, so existing imports work). PermissionGuard reuses `req.mfaChecked` / `req.authPermissions` to avoid repeating the two queries.
- Decorator-only edits: 15 legacy controllers in projects, audits (3), findings, overview, reports, security (2), suppressions (3), audit-compare, architecture, api-inventory, sarif, org-settings now have `@RequirePermission`: 17 class-level defaults + 18 method-level overrides = 35 decorators. All use existing catalogue ids and the default member mapping (read/write/run/triage/export are all in `DEFAULT_MEMBER_PERMISSIONS`), so owner and plain member behave as before.
- org-settings: `@Roles('owner')` on PUT /org/policy and POST /projects/:id/delete-source became `policy.manage` (not in the member default); `RolesGuard` removed from that controller. Member error text is now "Insufficient permission" (was "Insufficient role"). Reads use `members.read`.
- No new permission ids, no `admin` role, no migration, no shared package change.

## Not done (outside the owned paths)
`@Roles('owner')` still in billing, crypto-keys, monitoring, notifications, residency, sandbox, live-results, ai-settings, support-access (9 controllers). They now honour the two-factor rule through SessionGuard but are not custom-role aware. Other legacy controllers (advisory, ai, github, github-write, live-targets, readiness, remediation, reports-pdf, security-modules, t2, orgs) are covered for MFA but have no `@RequirePermission`.

## Verification (package-local, no containers)
- `npx tsc --noEmit -p tsconfig.json`: 0 errors.
- `npx jest --runInBand` over src/{auth,rbac,sso,org-settings,projects,audits,findings,overview,reports,security,suppressions,audit-compare,architecture,api-inventory,sarif}: 69 suites, 879 tests; first run 877 passed / 2 failed (old org-settings spec asserted RolesGuard); after rewriting that spec all pass (re-run of org-settings + session specs: 3 suites, 23 tests passed).
- Specs: `auth/session.guard.spec.ts` rewritten, 17 tests (11 new: blocked legacy route 403 with code, write route, enrol and GET /me exempt, grace/enrolled pass, non-enforced unchanged, no policy row, member/owner matrix, viewer restricted, removed member, no perms read when undeclared); `org-settings.controller.spec.ts` 3 tests now run the real SessionGuard; `session-idle.spec.ts` adjusted for the new constructor.
