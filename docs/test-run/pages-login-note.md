# Login pages note (/login/mfa, /login/mfa-enrol, /login/sso)

Built: apps/web/src/app/login/{mfa,mfa-enrol,sso}/page.tsx; components in apps/web/src/components/auth (MfaStep, MfaEnrolStep, SsoStart, WhatIsThis; LoginForm and MfaChallengeForm edited); logic in apps/web/src/lib/auth (flow.ts, api.ts, secret-holder.ts). Tests: lib/auth/flow.test.ts, components/auth/auth-pages.test.tsx.

## Hub edits needed
- Middleware: none. PUBLIC_PATHS already contains "/login" and isPublic matches "/login/..." by prefix, so /login/sso, /login/mfa and /login/mfa-enrol are public.
- Sidebar / nav: none (auth pages have no nav).
- Optional: after a 403 mfa_enrolment_required on any app call, the app shell should route to /login/mfa-enrol (no token = session mode). Helper: isMfaEnrolmentRequired in apps/web/src/lib/auth/flow.ts. Not wired globally because api-client.ts is shared.
- Existing bug fixed in login: lib/auth-api.ts login() treated a 'mfa_enrolment_required' body as signed in. LoginForm now uses passwordStep (lib/auth/api.ts). auth-api.ts itself was not edited; the integrator may drop its unused login().

## API gaps
1. No email-domain to organisation lookup (docs/sso.md section 8): /login/sso asks for the org slug only.
2. SSO callback failures redirect to /login?sso_error=<code>, not /login/sso; the login page shows the message and links to /login/sso. Verified redirects to <returnTo>?sso=verified (the owner's settings page must show it; /login/sso also shows it if returnTo points there).
3. 429 bodies carry retryAfterSeconds on the server but ApiError drops it, so throttle copy has no countdown.
4. No separate lockout code: wrong/expired challenge and wrong code are both 400/401 with the same text, so copy covers both.
5. No QR: no QR library in apps/web and rendering is text-only; the setup key and otpauth link are shown as text.
6. Enrol-token start/verify answer 409 already_enrolled and 401 expired; shown as dead ends with a link back to sign in.
