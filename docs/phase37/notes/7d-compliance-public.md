# Integration note: 7d-compliance-public (Phase 7: compliance evidence, status page, methodology, support access)

Built only, nothing run. All paths below are relative to the repo root unless marked `phase37/`.
Staged files are copied to the same path without the `phase37/` prefix.

## 1. Shared barrel (`packages/shared/src/index.ts`)
Add: `export * from './compliance.js';` (use the same `.js` suffix style as the other lines).
Exports: `COMPLIANCE_DISCLAIMER`, `looksLikeSecret`, `COMPLIANCE_CATALOGUE(_VERSION)`, `findControl`, `EVIDENCE_KINDS`, `CreateEvidenceRequestSchema`,
`STATUS_IMPACTS`, `INCIDENT_STATES`, `PostIncident*Schema`, `SUPPORT_SCOPES`, `SUPPORT_SCOPE_INFO`, `SUPPORT_GRANT_*`, `CreateSupportGrantRequestSchema`,
`StaffReadAuditLogRequestSchema` and the DTO types. Name clash check before merge: none of these names exist in the live barrel as of 2026-12-01.

## 2. Nest modules (`apps/api/src/app.module.ts`)
Import `ComplianceModule` (from `./compliance/compliance.module`) and `SupportAccessModule` (from `./support-access/support-access.module`).
`SupportAccessModule` itself imports `ComplianceModule` (for `StaffTokenGuard`). Both import `DbModule`; `SupportAccessModule` also imports `AuthModule`.

## 3. Environment (`apps/api/src/config/env.schema.ts`, `.env.example`)
| Name | Rule | Fake example | Default |
|---|---|---|---|
| `STAFF_API_TOKENS` | optional string; comma-separated `label:sha256hex:roles`; label `[A-Za-z0-9_.@-]{1,64}`, hex = 64 chars, roles from `support`,`status`,`compliance` joined by `+`. Secret-class value: never log. Production must require at least one valid entry only if staff features are used; empty = all staff routes refuse (fail closed). | `alice:0000000000000000000000000000000000000000000000000000000000000000:support+status` | empty |
| `NEXT_PUBLIC_ACCURACY_REPORT_URL` (web) | optional, https URL only (the page ignores anything else) | `https://example.invalid/accuracy-report` | unset: page says "not published yet" |

No new feature flag: support access is off per organisation by construction (no grant row = no access) and the status page is passive.
Token creation (not in code): generate 32+ random bytes, give the person the raw value, put only `sha256(raw)` in env. Never reuse a worker token.

## 4. npm dependencies
None added. Uses `zod`, `pg` (via DbService), `@nestjs/*`, `express` types, `node:crypto` already in the API.
Web uses `next`, `@audit/shared`, existing `WhatIsThisPage`. Tests assume jest (api) and vitest (web), as in the live repo; TODO(pin on first install): confirm `vitest` import style matches `apps/web` config.

## 5. Migration
`phase37/apps/api/db/migrations/0034_compliance_support_status.sql` (number 0034 as assigned). Requires 0001-0003 only.
Creates: `support_access_grants`, `support_access_actions` (tenant, RLS ENABLE+FORCE, tenant policies), `status_components` (seeded with 5 real components),
`status_incidents`, `status_incident_updates`, `compliance_evidence`, `compliance_assessments` (GLOBAL, see exceptions), functions `support_access_authorize`,
`support_read_audit_log` (SECURITY DEFINER, fixed search_path, EXECUTE only for audit_app), triggers `p7d_append_only`, `support_grants_guard`, `status_incidents_guard`.
- Expiry is enforced in Postgres (`expires_at > now()` inside the definer function). Grants live at most 7 days (CHECK). Only `revoked_at/revoked_by` can change, once.
- `audit_app` grants: grants table SELECT/INSERT + column UPDATE(revoked_*); actions SELECT only; status tables SELECT/INSERT (+ UPDATE(status, resolved_at) on incidents); evidence/assessments SELECT/INSERT. No DELETE anywhere.
- Writes `audit_log` rows with `actor_type = 'support'` (already allowed by the 0002 CHECK) and `actor_user_id NULL`.
- **Exception to "RLS keyed on app.current_org_id"**: the five global tables (status_*, compliance_*) hold no tenant data and have no `org_id`; they have RLS ENABLE+FORCE with `USING (true)` for `audit_app` and rely on grants plus the staff token for who may write. Reviewer to confirm this is acceptable.
- `org_id` FKs on the support tables have no CASCADE (like `audit_log`): deleting an org that has support history is refused. The retention/org-deletion owner must know this.
- Add cases to `tests/tenant-isolation` for `support_access_grants` and `support_access_actions` (cross-tenant SELECT blocked, audit_app cannot INSERT actions, cannot DELETE). The DB-level expectations are listed at the bottom of `support-access.service.spec.ts`.

## 6. Routes and guards
| Route | Auth | Notes |
|---|---|---|
| `GET /v1/public/status` | none | Public, read-only, 15 s in-memory cache + `Cache-Control: public, max-age=15`. **Add rate limiting** (global throttler or proxy) for this route. |
| `POST /v1/staff/status/incidents`, `POST /v1/staff/status/incidents/:id/updates` | `x-staff-token`, role `status` | `@SkipCsrf`. |
| `/v1/staff/compliance/*` (catalogue, evidence, assessment, assessments) | `x-staff-token`, role `compliance` | `@SkipCsrf`. |
| `POST /v1/staff/support-access/audit-log` | `x-staff-token`, role `support` | Logged action; denial also logged. |
| `/v1/support-access/{scopes,grants,grants/:id,actions}` | session + CSRF, `@Roles('owner')` | Owner-only. |
- **Proxy**: block `/v1/staff/*` and `/v1/internal/*` for public traffic (allow-list staff VPN/IP).
- **Route order**: all prefixes (`public/status`, `staff/...`, `support-access/...`) are new static prefixes; no overlap with existing controllers whatever the import order.
- `main.ts`: no change needed (prefix `v1`, cookies, CSRF already global). Staff routes send no cookie.
- `StaffTokenGuard` (in `compliance/staff-token.guard.ts`, exported by `ComplianceModule`) is generic. Other 7x builders must NOT copy it: if they need staff routes they import it from here (tell them; roles can be extended in `StaffRole`).

## 7. Web
- New public pages: `phase37/apps/web/src/app/(public)/methodology/page.tsx`, `(public)/status/page.tsx`, plus `layout.tsx`, `status-data.ts`, `methodology-content.ts`, `status-data.test.ts`. Route group means URLs are `/methodology` and `/status`.
- **Required edits to existing files (not staged by me):**
  1. `apps/web/src/components/AppShell.tsx`: `BARE_PATHS = ["/login", "/signup", "/methodology", "/status"]`, otherwise the signed-in sidebar and header wrap the public pages.
  2. `apps/web/src/middleware.ts`: `PUBLIC_PATHS = ["/login", "/signup", "/methodology", "/status"]`, otherwise anonymous visitors are redirected to login.
  3. CSP/static note: the root layout reads the nonce header, which makes every page dynamic. The public pages therefore are NOT statically exported; they are server-rendered with a 15 s fetch revalidate. If true static export is wanted later, the public pages need their own root layout (move them out of the shared root) and a CSP without per-request nonce. Decision for integrator/owner.
- Sidebar: no new link (these are public pages). Add footer or login-page links to `/methodology` and `/status` if desired.
- **Not built (outside my paths)**: the customer-facing page to grant, list and revoke support access and to view staff actions (suggest `apps/web/src/app/settings/support-access/page.tsx` using the endpoints above and `SUPPORT_SCOPE_INFO` for plain-language scope text, with a SettingsFrame entry). Until then the API works but customers have no UI. Open question 3.
- Pages render text only (React-escaped, no `dangerouslySetInnerHTML`), validate the API response (`parseStatus`), and show an honest "could not load" state instead of "all operational".

## 8. Runner / queue / worker / token scope
None. No worker, queue, scanner container, or `MODULE_CHECKS` / `IMPLEMENTED_MODULES` change (this key adds no audit module).

## 9. CI
- `pnpm --filter @audit/api test` and `@audit/web test` pick up the new specs automatically.
- Add the 0034 cases to the existing `tenant-isolation` job.
- No new job needed.

## 10. Flag/gate behaviour
- No feature flag. Default state is safe: zero grants means zero staff access; empty `STAFF_API_TOKENS` means zero staff routes work.
- Source code, secret values and report bodies are not grantable (no scope exists; a CHECK on `scopes` is an allow-list). Staff read path is limited to `audit_log` summary columns (no ip, user agent, metadata).
- Any future staff read must call `SupportAccessService.authorize()` first (exported). Reviewers: reject a staff route that reads tenant data without it.

## 11. Legally sensitive
- No page or doc claims SOC 2 compliance, certification or attestation; `COMPLIANCE_DISCLAIMER` is attached to every gap assessment. Please keep marketing copy consistent.
- TSC criteria numbers in the catalogue are from memory (marked TODO in code): the auditor owns the mapping.
- Support-access consent wording (`SUPPORT_SCOPE_INFO`) is a customer-facing promise about what staff can see: needs legal review before real customers.
- Status page text is public and written by staff: define who may post and a review rule (a bad post is a public statement). Incident-notification duties to customers are a legal matter (docs/11 item 6).
- Methodology page limitations text and "no issues found in assessed scope" wording should be reviewed by counsel before publishing.
- The operational checklist is internal. It contains unfinished rows by design; do not hand it to customers.

## 12. Open questions
1. Is `USING (true)` RLS on the five global tables acceptable, or should reads/writes go through SECURITY DEFINER functions only (the 0016 webhook pattern)? Current choice is simpler; functions are stricter.
2. Staff identity is a token label with no MFA. Is that enough for the design-partner phase, or should staff use SSO from 7a (then `StaffTokenGuard` should be replaced)?
3. Who builds the customer UI for support access (see section 7)?
4. Public pages and the nonce CSP (section 7 item 3): keep dynamic, or split the root layout?
5. Where is the accuracy report hosted, and who updates `NEXT_PUBLIC_ACCURACY_REPORT_URL`?
6. Status page hosting: it should live apart from the app so it survives an app outage. The current build serves it from the same web app and API.
7. Should the `reason` text of a support grant be shown to staff? Currently it is stored for the customer's record and not returned by any staff route.
