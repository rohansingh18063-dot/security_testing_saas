# D-2026-42: SSO, MFA policy and RBAC (Phase 7a, 7e)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-42
Date: 2026-12-02
Decision:
  1. Per-org OIDC SSO with JIT member creation, MFA policy (org-wide requirement), and RBAC with custom roles. Migration 0031 widens roles (adds `admin`), adds owner-grant and last-owner triggers, and `sso_login_states` that audit_app cannot read. SSO config and enforcement are off until an org owner acts; SSO secret is write-only. `sso.enforce` is owner-only.
  2. IdPs that omit `email_verified` are refused by design. Org discovery by email domain is deliberately absent (slug only).
  3. Consequences of 0031: seed rows inserting `owner` as audit_app fail (`owner_required`); the sole owner cannot be deleted or demoted (`last_owner`); delete the organisation first when deleting an org.
  4. The staged /settings/security page replaces the live account-MFA page and keeps the account MFA panel inside it (live copy saved at docs/phase37/notes/live-settings-security-page.tsx.bak.txt). Login pages for SSO, /login/mfa and /login/mfa-enrol are not built.
Options considered: Platform kill switch FEATURE_SSO_ENABLED (not in the contract; open). Break-glass code for SSO lock-out vs operator database action (open).
Evidence (links to docs/spikes/reports): docs/phase37/notes/7a-sso-rbac.md, 7e-web-enterprise.md; docs/sso.md; plan C11, C21. IdP behaviour unverified against any real IdP.
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: Merge 0031 before enabling remediation. In-memory SSO and enrolment rate limiters should move to Redis. Privacy notice and DPA must cover employee data from the IdP and JIT accounts for people who have not accepted terms (no acceptance screen exists).
Open decisions:
  - Add an `admin` role approval path: today only owners approve or verify.
  - FEATURE_SSO_ENABLED platform kill switch wanted?
  - Break-glass code for SSO-only lock-out.
  - Who owns terms acceptance for JIT accounts?
  - Way in for passwordless JIT members after SSO removal (no password reset yet).
  - Owner-controlled 'trust this IdP's email' switch for IdPs without `email_verified`?
  - Enterprise web pages still show 'unavailable' parts where the API has no route (see 7e note).
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
