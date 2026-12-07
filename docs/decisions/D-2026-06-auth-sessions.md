# D-2026-06: Authentication, sessions and CSRF

Status: Proposed - owner to confirm

```
Decision ID: D-2026-06
Date: 2026-11-30
Decision:
  1. Sessions are server-side and opaque. The cookie 'audit_session' holds 32 random bytes
     (crypto.randomBytes), base64url encoded. Only the SHA-256 of the token is stored (sessions
     table, bytea column). A database leak therefore does not give out usable session cookies.
     Cookie flags: HttpOnly, Secure in production (COOKIE_SECURE), SameSite=Lax, Path=/.
     Absolute expiry 7 days (SESSION_TTL_DAYS). Logout revokes the row.
  2. Passwords are hashed with Argon2id. Proposed parameters, from the OWASP Password Storage
     Cheat Sheet minimum for Argon2id: memory 19 MiB (19456 KiB), iterations 2, parallelism 1.
     Why Argon2id: it is memory-hard (limits GPU/ASIC cracking) and the hybrid variant resists
     both side-channel and tradeoff attacks. Why these numbers: they are the published minimum
     and keep a hash near tens of milliseconds on a small VM, so login is not a cheap
     denial-of-service lever. They can be raised later: the hash string records its parameters,
     so old hashes still verify and can be rehashed at next login.
     The code (apps/api/src/auth/auth.service.ts) uses the npm package 'argon2' with
     memoryCost 19456, timeCost 2, parallelism 1, matching the above. UNVERIFIED: the OWASP
     figures are quoted from memory, and 'argon2' was not yet listed in apps/api/package.json
     when this was written (see docs/known-unknowns.md).
  3. CSRF uses double-submit. GET /v1/auth/csrf sets cookie 'audit_csrf' (not HttpOnly, so the
     web app can read it). Every non-GET request must send the same value in header
     'x-csrf-token'; the API compares them in constant time. SameSite=Lax on the session cookie
     is a second layer, not a replacement.
  4. Login errors are generic. Unknown email and wrong password return the same error code and
     message and spend equal hashing time (a dummy hash is verified when the user is not found),
     so neither the response nor the timing reveals which emails exist.
     Known limit: signup reports "email already registered" (409), so email existence can still
     be probed there. Accepted for the alpha; fix with email verification later.
  5. Throttling: an in-memory login throttle in Sprint 1 (per IP and per email key). It resets
     when the process restarts and does not work across multiple API instances. Moves to Redis
     in Sprint 12 (hardening).
  6. MFA (TOTP) is not built in Sprint 1. The users table and auth_get_user_by_email already
     expose mfa_enabled so the login flow can grow a second step. Planned for Sprint 12 or the
     first week of Phase 2 (docs/14 section 2).
Options considered:
  - JWT access tokens: stateless but cannot be revoked before expiry without a deny list, and
    put claims in the browser. Opaque server-side sessions are simpler to revoke and audit.
  - Storing the raw token: simpler, but a read-only database leak would allow account takeover.
  - bcrypt or scrypt: acceptable, but Argon2id is the current OWASP first choice.
  - Synchronizer-token CSRF (token kept in the session row): stronger against subdomain cookie
    injection, needs a lookup per request. Double-submit plus SameSite=Lax is enough for a
    same-site app in Phase 1. A signed double-submit (HMAC with SESSION_SECRET) is a cheap
    upgrade to consider.
  - Third-party auth (Auth0, Clerk): faster, but adds a vendor and data processor. Out of scope
    for the solo plan.
Evidence (links to docs/spikes/reports):
  - docs/05-security-architecture-and-threat-model.md (T11 web vulns, T12 account takeover)
  - docs/07 API spec (auth endpoints, error format)
  - docs/14-phase1-solo-build-plan.md section 2 (MFA late) and section 4, Sprint 1
  - Hash timing measurement: none yet. Nothing has been run.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - No idle timeout yet (30-minute idle expiry is specified but not built). Only the 7-day
    absolute expiry applies.
  - No email verification, password reset, breached-password check or session-management UI yet.
  - In-memory throttle is per-process; do not run more than one API instance until Sprint 12.
  - Behind a proxy, TRUST_PROXY must be set correctly or the throttle keys on the proxy IP.
  - Web app must call GET /v1/auth/csrf before its first non-GET request and send
    credentials: 'include' on every fetch.
  - Re-measure Argon2id time on the real alpha VM and adjust parameters.
Review date: 2027-01-15 (after Sprint 1; again before the alpha, gate G2)
```
