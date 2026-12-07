# D-2026-25: TOTP MFA and session idle timeout

Status: Proposed - owner to confirm

```
Decision ID: D-2026-25
Date: 2026-12-01
Decision:
  1. TOTP (RFC 6238: SHA-1, 6 digits, 30 s step) is implemented with node:crypto only; no new
     dependency. Replay inside a step is blocked (the step is consumed once).
  2. At rest: the TOTP secret is encrypted with AES-256-GCM under MFA_ENCRYPTION_KEY (base64, exactly
     32 bytes; required when NODE_ENV=production, validated at boot whenever set). Recovery codes are
     stored only as HMAC hashes (key derived with HKDF from the master key, separate label) and each
     works once. The login-challenge HMAC key is also derived from the master key under its own label.
     Rotating the key forces users to re-enrol (no key versioning yet).
  3. Login becomes two steps for MFA users: POST /v1/auth/login returns { status: 'mfa_required',
     challenge } and NO cookie. The challenge is a signed, stateless token (5 minutes, typ 'mfa',
     carries userId, orgId, role). The second step (POST /v1/auth/mfa/login) opens the session.
     Failures of the second step all return the same 401 'Invalid or expired code'.
  4. Database: tables user_mfa and user_mfa_recovery with no privileges for audit_app; access only
     through SECURITY DEFINER auth_mfa_* functions (migration 0013). users.mfa_enabled drives login.
  5. Idle timeout: sessions idle for more than 30 minutes are rejected (zero rows from
     auth_get_session, so SessionGuard answers 401). last_seen_at is touched at most once per minute
     (migration 0014).
  6. Password-login throttle moves to Redis: 5 failures per 15 minutes per key
     sha256(ip:lowercased-email); no email or IP is stored. CHOICE: if Redis is unreachable the
     throttle FAILS OPEN (availability over lockout), logs a warning with the error class only, and
     fails fast (no offline queue). Switching to fail-closed means rethrowing in the catch blocks of
     login-throttle.ts.
  7. The MFA second-step attempt limiter (5 per 15 minutes per user) is still in memory per process.
Options considered:
  - A. node:crypto TOTP with AES-GCM (chosen): minimal supply-chain surface.
  - B. A TOTP library: less code to own, one more dependency to pin and audit.
  - C. Fail-closed throttle: stronger against brute force during an outage, but a Redis outage would
    lock everyone out of login. Left as a documented switch.
  - D. Stateful challenge in the database: stops replay inside 5 minutes, but adds writes before auth.
Evidence (links to docs/spikes/reports):
  - docs/05, docs/14 Sprint 12, docs/integration/g1, g2, g3
  - apps/api/src/auth/mfa, apps/api/src/auth (throttle), migrations 0013 and 0014
  - Nothing run yet. node-pg serialisation of Buffer[] into bytea[] is unverified.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - During a Redis outage brute-force protection on login is off; monitor "login throttle: redis
    unavailable".
  - The in-memory MFA limiter multiplies with the number of API instances; move it to Redis.
  - No audit_log row is written for MFA enable or disable (the SQL signatures carry no org id).
  - apps/api/db/README.md may still say auth_get_session is read-only; it now writes.
  - No QR code in the web page (no QR library); setup key and otpauth link are shown.
Review date: 2027-01-15
```
