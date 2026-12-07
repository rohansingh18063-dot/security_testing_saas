# g1-api-mfa: integration notes

Part: TOTP MFA (API side). Nothing here is wired yet; the integrators must do the following.

## Shared package
- Re-export `packages/shared/src/mfa-api.ts` from `packages/shared/src/index.ts`.
  Names (no clashes found by grep): `MfaStatusResponseSchema/Type`, `MfaEnrollStartResponseSchema/Type`,
  `MfaCodeRequestSchema/Type`, `MfaEnrollVerifyResponseSchema/Type`, `MfaLoginRequestSchema/Type`,
  `LoginResponseSchema/Type`.

## Nest
- `apps/api/src/app.module.ts`: import `MfaModule` from `./auth/mfa/mfa.module`
  (it imports `AuthModule` + `DbModule` itself; no cycle).
- Routes added under `/v1/auth/mfa`: `status`, `enroll/start`, `enroll/verify`, `login`, `recovery/regenerate`, `disable`.
  `login` is public (needs the signed challenge); the others use `SessionGuard`. Global `CsrfGuard` applies to all POSTs.
- `main.ts`: nothing.

## Env
| Name | Validation | Example (fake) |
|---|---|---|
| `MFA_ENCRYPTION_KEY` | base64 that decodes to exactly 32 bytes. REQUIRED when `NODE_ENV=production` (fail-fast at boot, e.g. via `parseMasterKey` from `auth/mfa/crypto`). Optional in dev/test, but then MFA enrolment and any login of an MFA-enabled user fail with a 500 naming the variable (never a silent bypass). | `AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=` (32 x 0x01; test only) |

Generate a real one with `openssl rand -base64 32`. Add to `.env.example` with the fake value above.
Rotating the key invalidates stored TOTP secrets and recovery hashes (users must re-enrol); there is no key-versioning yet.
The recovery-code HMAC key and the login-challenge HMAC key are HKDF-derived from it under separate labels.

## npm dependencies
None. `node:crypto` only (HKDF, HMAC, AES-256-GCM).

## Migration
- `apps/api/db/migrations/0013_mfa.sql` (tables `user_mfa`, `user_mfa_recovery`, no privileges for `audit_app`, seven `auth_mfa_*` SECURITY DEFINER functions).
- `auth_mfa_enable` / `auth_mfa_disable` also set `users.mfa_enabled`, which the existing `auth_get_user_by_email` already returns; login relies on that flag.
- Needs `users.mfa_enabled` / `users.mfa_secret` from 0002 (exist). `users.mfa_secret` is unused (cleared on disable).

## Behaviour changes to know about
- `POST /v1/auth/login` now returns `{ status: 'ok', userId, orgId, role }` with the cookie, or `{ status: 'mfa_required', challenge }` with NO cookie.
  Existing web code that only reads `userId/orgId/role` keeps working; the web-mfa owner must handle `mfa_required`.
- `AuthService.login` returns `LoginResult` (`status` discriminator); `AuthService.openSession` is now public (used by `MfaService`).
- Challenge payload is `{ userId, orgId, role, exp, typ: 'mfa' }`: `role` was added to the contract fields so the second step needs no extra lookup. 5 minute life, stateless (replayable inside it; the second step is protected by step-replay blocking and the limiter).
- Second-step failures all return the same 401 `Invalid or expired code`. Code-gated actions (enrol verify, regenerate, disable) return 400 with the same message.
- Attempt limiter for the second step and code-gated actions: `auth/mfa/attempt-limiter.ts`, 5 failures per 15 min per user id, in memory and per process. It is independent of `LoginThrottle` on purpose. With several API instances the budget multiplies; moving it to Redis alongside the password throttle (g3) is a follow-up.
- No `audit_log` rows are written for MFA enable/disable (the contract SQL signatures have no org id). Add via a later migration if wanted.

## Uncertainty
- `bytea[]` parameter: `MfaService` passes a `Buffer[]` to `auth_mfa_set_recovery`. node-pg is believed to serialise Buffers inside arrays as hex bytea, unverified. If an integration test fails here, send hex strings and `decode(h,'hex')` in SQL.
- Specs were written, not run. `mfa.service.spec.ts` uses an in-memory model of the SQL functions; the SQL itself needs a real-database test (tenant-isolation harness style): consume_step concurrency, recovery single use, no direct table access for `audit_app`.

## Not needed
Worker registrations, CI jobs, IMPLEMENTED_MODULES, web menu links (the web part is owned by web-mfa).
