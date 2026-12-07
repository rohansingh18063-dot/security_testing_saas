# Single sign-on, enforced two-factor and custom roles (Phase 7a)

Status: built, not run. Nothing in this document has been tested against a real identity provider (IdP). Every claim below is about what the code is written to do, and the written tests that assert it.

## 1. What an organisation gets

| Feature | What it does | Default |
|---|---|---|
| OIDC single sign-on | Members sign in with the organisation's own identity provider (authorization code flow with PKCE). | Off. An owner must configure it. |
| Just-in-time accounts | First sign-in creates a plain member account, only for email domains the owner listed. | On once SSO is on; can be switched off. |
| SSO only | Password sign-in is switched off for the whole organisation. | Off. Needs a recorded test sign-in first. |
| Required two-factor | Every member must have an authenticator app, after a grace period the owner chooses (0 to 30 days). | Off. |
| Custom roles | Owners and delegated admins build roles from a fixed permission list and assign them to members. | The two default roles (owner, member) are unchanged. |

SCIM (automatic user provisioning and removal from the IdP) is **out of scope**. Removing a person at the IdP does not remove them here: it only stops them signing in through SSO. Members must be removed in the Members screen. SAML is out of scope too.

## 2. Sign-in flow (OIDC)

1. The browser opens `GET /v1/auth/sso/start?org=<slug>`. The server generates `state`, `nonce` and a PKCE verifier, stores the verifier and nonce **encrypted** against the SHA-256 of `state` (10 minute life), sets an HttpOnly binding cookie, and redirects to the IdP.
2. The IdP redirects the browser to `GET /v1/auth/sso/callback?code=...&state=...`.
3. The server consumes the state (one atomic update, so a replayed callback is refused), checks the binding cookie, exchanges the code server-side with the client secret and verifier, and verifies the ID token.
4. The identity decision is made in one SQL function (`sso_complete_login`).
5. The organisation's two-factor rule decides the outcome: session, two-factor challenge, or "enrol first".
6. The browser is redirected to the web app. A session is a cookie. A challenge or enrolment token travels in the URL **fragment** (never sent to any server). Failures carry a stable code only (`/login?sso_error=<code>`), never IdP text.

### What is validated on the ID token

Signature (RS256 or ES256 only; `none` and HMAC algorithms are refused before any key is touched), key chosen by `kid` from the organisation's JWKS only (RSA at least 2048 bits, P-256 only), `iss` exact match, `aud` contains our client id (and `azp` equals it when there are several audiences), `exp`/`nbf`/`iat` within 60 seconds of skew, `nonce` equals the one bound to this attempt, `sub` present, `email` present and `email_verified` the JSON boolean `true` (the string `"true"` is refused).

### Account rules (why an IdP admin cannot take over any account)

`users` is a global table, so an organisation's IdP must not be able to claim any email address.

1. A known identity (organisation, issuer, `sub`) signs in as its linked user. Email is ignored from then on.
2. No identity yet and the email belongs to an existing user: linked **only** if that user is already a member of this organisation and has no other identity here. A user who exists but is not a member is refused (`account_exists_elsewhere`).
3. No user at all: created only if just-in-time is on, always as `member`, never as owner, with no password.
4. A removed member keeps no access: their identity without membership is refused, and removal also deletes the identity link.

Domain check: exact match against the owner's list. `example.com` does not admit `evil-example.com`, `example.com.evil.io` or `sub.example.com`. It is checked in the application and again inside the SQL function.

## 3. Setting it up (owner)

1. At the IdP, create an OIDC web application. Register the redirect URI shown on the SSO settings page (`<API_PUBLIC_URL>/v1/auth/sso/callback`). Note the issuer, client id and client secret.
2. In Settings, Security, Single sign-on: enter the issuer, client id, client secret and allowed email domains. On save the server reads the issuer's discovery document (HTTPS, public addresses only, issuer must match exactly, PKCE S256 must be offered) and stores the endpoints it validated. The secret is encrypted and cannot be read back.
3. Switch SSO on, then press **Test sign-in**. Complete it with **your own** account (same email as your login). This records that the setup works and links your identity.
4. Only then can **SSO only** be switched on. This is the lock-out guard: the database refuses `enforce_sso` unless a test sign-in succeeded (`org_sso_enforce_needs_verified`). Changing the issuer, client id or secret clears the test and the enforcement.

### Lock-out recovery

If the IdP is down or misconfigured while SSO only is on, nobody can sign in with a password, owners included. This is deliberate ("no password fallback"). Recovery is by the platform operator turning enforcement off in the database, which is a support action that must be recorded (see Phase 7d support access). Document this in the customer-facing admin guide before enabling the feature. Open question: whether to offer a printable one-time break-glass code per owner.

## 4. Required two-factor

Reuses the Phase 1 authenticator-app (TOTP) flow.

- The owner switches the rule on with a grace period. The acting admin must already have two-factor on (so they cannot lock themselves out).
- During grace, members without two-factor may sign in and see a banner.
- After grace, a member without two-factor cannot get a session: password or SSO sign-in returns an **enrolment token** (valid 10 minutes, its own signing key and type, so it can never be used as a login challenge). The web app shows the enrolment page; a session is opened only after a code from the newly enrolled secret verifies. Existing sessions are refused with `403 mfa_enrolment_required` on the next guarded request, except the enrolment and "who am I" routes.
- Members who already have two-factor are asked for it as before. For SSO sign-ins, an owner may opt in to trusting the IdP's `amr` claim as the second factor (`acceptIdpMfa`, off by default; it is only as strong as the IdP's own setup, which we cannot verify).

## 5. Custom roles

- Default roles are unchanged: `owner` has every permission, `member` has the default member set (view, run audits, triage, reports, view members).
- A custom role is an explicit list of permissions from the code catalogue (`packages/shared/src/rbac.ts`). A member with a custom role has **exactly** that list, so a role can be narrower than the default (a read-only viewer). Owners cannot carry a custom role.
- Some permissions are owner-only and can never be placed in a custom role: enforce SSO, billing (`org.billing`), delete the organisation, add or remove owners, encryption keys (`keys.manage`), AI settings (`ai.settings.manage`), data residency (`residency.manage`), sandbox gate (`sandbox.manage`), live scanning ownership and opt-in (`live.manage`), support access (`support_access.manage`), GitHub write opt-in (`github_write.manage`), and patch approval and apply (`remediation.approve`, `remediation.apply`). Grantable additions: `remediation.read` (also in the default member set), `monitoring.manage` and `notifications.manage` (not in the default member set, so a plain member still cannot change schedules or destinations).
- Checks are made from the live database on every request (no cache): a role edit or removal applies on the next request.

### Privilege-escalation rules (enforced in the service inside one transaction, and tested)

- You cannot give a role, or a person, a permission you do not hold.
- You cannot edit or delete a role that holds anything you lack, even to make it smaller.
- You cannot change or remove a person who can do more than you can.
- Only an owner can create or remove an owner (including promoting yourself).
- The last owner can be neither demoted nor removed. The service locks all owner rows before counting, and a database trigger enforces the same rule as a backstop. A second trigger refuses any owner creation by the app role unless the current user is an existing owner.
- Every role and membership change writes an activity-log row in the same transaction as the change.

### Existing routes (limit closed)

`SessionGuard` now applies both rules to EVERY session-authenticated route, legacy and new:

- **Org-enforced two-factor:** a member without two-factor after the grace period gets `403 mfa_enrolment_required` on any session route (for example `GET /v1/projects`), not only on routes behind `PermissionGuard`. Reachable while blocked: `GET /v1/auth/mfa/status`, `POST /v1/auth/mfa/enroll/start` and `/verify`, `GET /v1/me`, `GET /v1/rbac/me`, the enrolment-token routes (`/v1/auth/mfa-enrol/*`, no session) and `POST /v1/auth/logout` (no session guard). Orgs without enforcement behave as before.
- **Custom roles:** the legacy Phase 1/2 session routes in projects, audits, findings, overview, reports, security, suppressions, audit-compare, architecture, api-inventory, sarif and org-settings now carry `@RequirePermission(...)`, enforced by `SessionGuard` from the live membership. The default owner and member behaviour is unchanged (owner has everything; a plain member has the default set), and a narrow custom role (a viewer) is now restricted on those routes.
- **Migrated (2026-12-07):** billing, crypto-keys, monitoring, notifications, residency, sandbox, live-results, ai-settings and support-access no longer use `@Roles('owner')`; they use `@RequirePermission` (owner-only ids stay owner-only, so behaviour is unchanged; `monitoring.manage` and `notifications.manage` can be given to a custom role). remediation, github-write, live-targets, ai, advisory, readiness, reports-pdf, t2, security-modules also carry `@RequirePermission` using the default member set where members had access before. Plain read routes that were open to every member (billing plans/subscription/usage, monitoring overview, notification lists, residency read, ai-usage) have no permission and stay open. Still without a permission: `github.controller` (service-level owner checks apply), `orgs`. Routes that are not session-authenticated (worker, webhook, staff, enrolment-token) are out of scope.

## 6. Security properties (what is stored and logged)

- Client secret: AES-256-GCM, key derived from `SSO_ENCRYPTION_KEY`, authenticated with the organisation id. Never returned, never logged, never in an audit row (the audit writer also drops secret-looking keys).
- Per-login secrets (PKCE verifier, nonce, browser binding): AES-256-GCM against the state hash, 10 minutes. The raw `state` is never stored.
- Tokens: only the ID token is read from the token response. Access and refresh tokens are discarded, never stored or logged. The IdP's error text is never shown or stored.
- Login CSRF: the callback must present the binding cookie set at start, so an attacker cannot feed a victim's browser their own code and state.
- Open redirect: `returnTo` must be a same-site relative path, otherwise `/`.
- SSRF: issuer and every endpoint are validated at save time (HTTPS, port 443, DNS names only, no internal-looking names) and again at connect time, where every resolved address must be public and the socket connects to the address that was checked. No redirects are followed. 5 second timeout, 1 MB cap.
- Rate limits: in-memory per process on start and callback (20 and 30 per minute per IP); see open questions.

## 7. Activity-log entries

`sso.config_updated`, `sso.config_removed`, `sso.enforced`, `sso.enforcement_removed`, `sso.verified`, `sso.identity_linked`, `sso.jit_provisioned`, `sso.login_succeeded`, `sso.login_failed` (reason code only), `sso.verify_failed`, `mfa_policy.updated`, `rbac.role_created`, `rbac.role_updated`, `rbac.role_deleted`, `rbac.member_role_changed`, `rbac.member_removed`.

## 8. Not built / honest limits

- No SCIM, no SAML, no IdP-initiated login, no logout propagation (signing out here does not sign out of the IdP; removing someone at the IdP does not end an existing session here).
- No discovery of the organisation from an email address: the login page needs the organisation slug (this avoids a public "which organisations use SSO" lookup).
- Members created by SSO have no password. If SSO is later removed they cannot sign in until a password reset flow exists (none exists in Phase 1). Linked identities are kept when SSO is removed so a re-setup keeps the same accounts.
- Not tested against any real IdP. TODO(pin on first install): confirm behaviour against Microsoft Entra ID, Google Workspace and Okta (Entra puts `email` in optional claims and may omit `email_verified`; such tenants will be refused until the claim is configured, by design).
- JWT verification uses `node:crypto` only. TODO(pin on first install): evaluate `jose` (exact version) as a replacement.

## 9. Legally sensitive

- SSO processes names and work email addresses from the customer's IdP: list the IdP as a customer-controlled data source in the privacy notice and the DPA data-flow description.
- Enforcing SSO or two-factor changes what the customer's employees must do to reach their work: the owner-facing copy says so and the change is audited.
- JIT provisioning creates accounts for people who never saw our terms: the first-sign-in screen must show the terms and privacy notice acceptance (open question for counsel and the web builder).
