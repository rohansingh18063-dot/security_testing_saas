# g2-web-mfa (workstream G, web MFA)

## Files
- apps/web/src/app/settings/security/page.tsx (new)
- apps/web/src/components/auth/mfa/{format.ts, format.test.ts, MfaChallengeForm.tsx, MfaSettingsPanel.tsx} (new)
- apps/web/src/components/auth/LoginForm.tsx (edited: second step)
- apps/web/src/lib/auth-api.ts (edited: `login` now returns `LoginResult`; added mfaLogin, getMfaStatus, mfaEnrollStart, mfaEnrollVerify, mfaRegenerateRecovery, mfaDisable)

## Integrator actions
- Shared re-exports: none needed. MFA wire types are declared locally in auth-api.ts; optionally swap for `@audit/shared` mfa-api.ts exports.
- Hard dependency: `@/components/settings/SettingsNav` (owner F) must exist as a default export taking `active: string`. This page passes `active="security"`; F's nav item for Account security should match that key (check F's key naming).
- Web menu: F's SettingsNav links to /settings/security. No Sidebar change.
- Env / npm / CI / runners / IMPLEMENTED_MODULES / main.ts: none.
- Any other caller of `login()` from auth-api.ts must handle the `LoginResult` return (only LoginForm calls it today).

## API assumptions (verify against api-mfa)
- POST /auth/login returns `{status:'mfa_required', challenge}` with no cookie; any other 2xx body counts as signed in.
- POST /auth/mfa/recovery/regenerate returns `{ recoveryCodes: string[] }` (contract does not state it).
- 401/400/403 on code endpoints are shown as "code did not work"; 429 as too many attempts.
- Recovery code alphabet is unknown: web only strips whitespace and checks a lenient shape (letters, digits, dashes, 8 to 40 chars).

## Behaviour notes
- No QR code: no QR library is a dependency, so the page shows the setup key and otpauth link with copy buttons. A QR library can be added later.
- Secrets, challenge and recovery codes live in React state only; the TanStack cache holds `{enabled}`. Recovery-code download uses a Blob URL, nothing in web storage.
- Active sessions: "Coming later".
- Tests (written, not run): components/auth/mfa/format.test.ts (vitest).
