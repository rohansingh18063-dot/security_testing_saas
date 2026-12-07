# 7e-web-enterprise: integration note

Built, not run. All paths under `apps/web/src/` (staged in `phase37/`).

## Pages (all `module="settings"`, each starts with a "What is this page?" box)
`/settings/sso`, `/settings/security` (MFA policy), `/settings/roles`, `/settings/keys` (key + region), `/settings/billing`, `/settings/notifications`, `/settings/monitoring`, `/settings/compliance`, `/settings/support-access`.

## Hub edits (not mine)
- Sidebar / settings landing: link the 9 pages. List is exported as `ENTERPRISE_LINKS` in `components/enterprise/ui.tsx`. Each page also renders a pill nav (`EnterpriseNav`) so none are orphaned.
- No shared barrel, env, module or CI change needed from this builder. No new npm deps (uses react-query, next, existing `apiFetch`, `ensureCsrf`, `PageHeader`, `WhatIsThisPage`, `ErrorNotice`, `formatDateTime`).
- Tailwind tokens used (already live): `settings-cyan-{50,200,700,900}`, `security-rose-*`, `findings-orange-*`. Confirm `settings-cyan-200` exists, else swap.
- Middleware: pages must sit behind the session guard like other `/settings/*`.

## Assumed API contract (align 7a-7d to this, or edit `lib/enterprise/api.ts` + `types.ts`)
Paths are relative to `/v1`. Non-GET sends CSRF via `ensureCsrf`. Flag-off = HTTP 503 with `error.code` ending `_disabled`; the page then shows "X is switched off".

7a:
- GET/PUT `/org/sso` body `{issuer, clientId, clientSecret?}`; GET returns `{configured, issuer, clientId, secretSet, enforced, lastTestAt, lastTestOk}` (never the secret). Disabled code `sso_disabled`.
- POST `/org/sso/test` -> `{ok, message}`. PUT `/org/sso/enforcement` `{enforced}`.
- GET/PUT `/org/mfa-policy` `{enforced, graceDays, membersTotal, membersWithoutMfa}` (counts nullable).
- GET `/org/roles` -> `{roles:[{id,name,description,builtin,permissions[],memberCount}], catalogue:[{key,label,description,group}]}`; POST `/org/roles`, PUT/DELETE `/org/roles/:id` (body `{name,description,permissions[]}`). Code `roles_disabled`.

7b:
- GET `/org/keys` -> `{keyVersion, rotatedAt, source:'platform'|'byok', healthy:boolean|null}`; POST `/org/keys/rotate`. Code `keys_disabled`.
- GET/PUT `/org/residency` -> `{region, allowedRegions:[{id,label}], locked}` / `{region}`.

7c:
- GET `/billing/overview` -> `{enabled, plan:{name,status,renewsAt}|null, usage:[{metric,label,used,limit|null}], invoices:[{id,number,amountCents,currency,status,issuedAt,url|null}]}`. Code `billing_disabled`. `enabled:false` also handled.
- GET `/notifications/settings` -> `{webhooks:[{id,url,events[],enabled,createdAt}], emailEvents[], eventCatalogue:[{key,label}]}`. Code `notifications_disabled`.
- POST `/notifications/webhooks` `{url,events[]}` -> `{id, secret}` (secret returned ONCE; the API must not return it again). PATCH `/notifications/webhooks/:id` `{enabled}`; DELETE same path.
- GET `/notifications/deliveries` -> array or `{deliveries}` of `{id,webhookId,event,status:'delivered'|'failed'|'pending',httpStatus|null,attemptedAt,error|null}`.
- GET `/monitoring/schedules` -> `{schedules:[{id,projectId,projectName,cadence:'daily'|'weekly'|'monthly',enabled,nextRunAt,lastRunAt,lastAuditStatus}], availableProjects:[{id,name}]}`; POST `{projectId,cadence}`; PATCH/DELETE `/monitoring/schedules/:id`. Code `monitoring_disabled`.

7d:
- GET `/compliance/evidence` -> array or `{evidence}` of `{id,control,title,source,collectedAt,status:'collected'|'stale'|'missing',summary}`.
- GET `/compliance/gaps` -> `{framework, generatedAt, controls:[{controlId,title,state,evidenceIds[]}]}`; state in `evidence_present|evidence_stale|no_evidence|not_assessed`. Anything else is shown as "Not assessed". Code `compliance_disabled`.
- GET `/org/support-access` -> array or `{grants:[{id,reason,grantedBy,grantedAt,expiresAt,revokedAt|null}]}`; POST `{reason,durationHours}` (1..72); DELETE `/org/support-access/:id` = revoke. GET `/org/support-access/log` -> array or `{entries:[{id,at,actor,action,resource}]}`. Code `support_access_disabled`.

## Safety behaviour
- Secrets: client secret and webhook secret are write-only. `stripSecretFields` removes any non-boolean key containing secret/password/privatekey from every GET response. `SecretField` has no value-from-server input. Webhook secret is held in React state only and dropped on dismiss; never stored in browser storage.
- Dangerous actions (enforce SSO, enforce MFA, rotate key, change region, delete role/webhook/schedule, revoke support) use `ConfirmDialog` with an exact typed phrase (`CONFIRM` in `logic.ts`). SSO enforcement is also disabled until a passing test sign-in exists. The server must independently enforce lockout protection; the UI check is advisory.
- Compliance page never says "compliant"/"secure"; disclaimer is fixed text (`COMPLIANCE_DISCLAIMER`, legal should review wording). Not-assessed is neutral-styled.
- Billing off: only the notice renders.
- Webhook URL validation client-side is a hint; the API must be the SSRF authority (private, metadata, localhost rejected).
- Support grants: UI caps at 72h; server must enforce and log every support view.

## Open questions
- Exact error codes for flag-off per feature (assumed `*_disabled`).
- Whether role/permission editing needs a "who can edit roles" permission shown in UI.
- No plan-change/checkout flow or invoice download beyond a provided https link; deliberately left out while billing is off.
- Pages are text-only; tests are `*.test.ts(x)` beside the code, written not run.

---

# REWRITE (reviewer fix): pages now match the staged APIs

The sections above describe the first, guessed contract and are SUPERSEDED. Every page, `lib/enterprise/api.ts`, `types.ts` and `logic.ts` were rewritten against the real controllers and `@audit/shared` DTOs. Built, not run.

## Endpoint map (paths relative to /v1)
| Page | Real routes used |
|---|---|
| `/settings/sso` | `GET/PUT/DELETE sso/config`, `POST sso/config/verify-start` (returns `{redirectUrl}`, browser navigates if https), `POST sso/config/enforce {enforce}` |
| `/settings/security` | `GET/PUT mfa-policy` `{required, graceDays 0..30}`; keeps the live account-MFA panel (see merge note) |
| `/settings/roles` | `GET rbac/me`, `rbac/permissions`, `rbac/roles`, `rbac/members`; `POST rbac/roles`, `PUT/DELETE rbac/roles/:id`, `PUT rbac/members/:userId/role {baseRole, customRoleId}`, `DELETE rbac/members/:userId` |
| `/settings/keys` | `GET org/encryption`; `GET/POST org/byok-keys`, `POST org/byok-keys/revoke`; `GET/POST org/llm-endpoints`, `POST org/llm-endpoints/disable`; `GET/PUT org/residency` |
| `/settings/billing` | `GET billing/subscription`, `plans`, `usage`; `GET billing/invoices`, `POST billing/checkout`, `POST billing/portal` only when `billingEnabled` |
| `/settings/notifications` | `GET/POST notifications/destinations`, `PATCH/DELETE .../:id`, `POST .../:id/test`, `POST .../:id/rotate-secret`, `GET notifications/deliveries` |
| `/settings/monitoring` | `GET monitoring`, `POST monitoring/schedules`, `PATCH/DELETE schedules/:id`, `POST schedules/:id/pause|resume`; project names from `GET projects` |
| `/settings/support-access` | `GET support-access/scopes`, `GET/POST support-access/grants`, `DELETE grants/:id`, `GET support-access/actions` |
| `/settings/compliance` | NOT BUILT. Folder holds only `README.md` |

## Behaviour that follows the API
- Flag-off: AI (BYOK, endpoints) = 503 `ai_disabled`; billing = 200 with `billingEnabled:false` on reads (page shows "Billing is switched off", information only, all payment buttons disabled, invoices/checkout/portal never called), provider routes 404 `feature_disabled`; monitoring = `enabled:false`; notifications 404 `notifications_not_configured`. 403 shows a no-access note.
- Secrets write-only: SSO client secret, BYOK key (input cleared and mutation cache reset after send); webhook signing secret shown once from the create/rotate response (state only, mutation reset). GET responses pass `stripSecretFields`.
- Confirm (typed phrase): enforce SSO, remove SSO, require MFA (when switching on), change region, delete role, change/remove member (owner changes), revoke BYOK key, delete destination, rotate signing secret, delete schedule, revoke support grant.
- Residency says "recorded only" when `enforcement` is `recorded_only`. Encryption `local-dev` provider is labelled development only.
- Monitoring cron validated with the shared `validateSchedule` (same as the API); times UTC; "re-scans the latest stored code".
- Support grants: scopes/ limits from the API, 1..168 hours (the old 72 h and `durationHours` were wrong).

## Merge notes
- `/settings/security` collides with a LIVE page of the same path (account MFA panel + sessions note). The staged file is a superset: it keeps `MfaSettingsPanel`, the sessions text and `SettingsNav`, and adds the org rule. Overwrite the live file, do not keep both. SSO test sign-in returns to `/settings/security?sso=verified`; the page shows a banner linking back to `/settings/sso`.
- `ENTERPRISE_LINKS` now has 8 entries (no compliance). Hub edit for the sidebar must not add `/settings/compliance`.
- Web imports runtime values (`normalizeDomain`, `validateSchedule`, `RoleNameSchema`, `canModifyRole`, `BYOK_REF_RE`, constants) from `@audit/shared`; the shared barrel edit (plan 1.4.1) must land first.
- `GapTable.tsx` and the old compliance page were deleted.

## API gaps (no backing API; the page shows an honest "not available yet" state or omits the control)
1. Compliance evidence and gap data for customers: only staff-token routes exist (7d). No customer endpoint, so no `/settings/compliance` page.
2. Key rotation and tenant key destruction from the UI: `crypto-keys` has no customer route (rotation is a background job). Shown as unavailable on Keys.
3. Count or list of members without two-factor: `GET mfa-policy` returns only the caller's own state. Shown as unavailable on Sign-in security.
4. Email destination verification: no verify endpoint and the email adapter sends nothing, so email destinations stay unverified. Shown on Notifications.
5. Per-org self-hosted LLM endpoints are stored but not used by the gateway (plan C22); page says so. No "test endpoint" route either.
6. SSO test result detail: only `verifiedAt` is exposed (no failure reason or history).
7. Billing: no invoice file download, cancel, or tax-detail routes (hosted portal link only). `checkout`/`portal` need a configured provider (all three Stripe values).
8. Break-glass for SSO lock-out: no route (support-logged action, plan section 6.4). Confirm text says so.
9. Notifications: no route to edit a destination's address; delete and recreate.
10. Monitoring and notifications have no per-project name in DTOs; the page maps ids using `GET projects`.
11. Custom-role permission "who can edit roles" is `roles.manage`; no route lists which members hold it.
12. Unowned: `/login/mfa`, `/login/mfa-enrol` and the SSO sign-in button (plan C33) remain unbuilt.
