# fix-web-gaps (apps/web only), 2026-12-07

1. Console noise: lib/feature-off.ts (codes ai_disabled, github_not_configured, feature_disabled, live_scan_disabled, ... ; no retry), global React Query retry = queryRetry; lib/ai/gate.ts checks GET /remediation/status (aiPatchesEnabled, existing, always 200, cached) before ai-settings, ai-usage, findings/:id/ai, narrative, explain, org/byok-keys and org/llm-endpoints, so an AI-off server sees no 503 from those routes (one 200 status call). GitHub has no status endpoint: useInstallations has retry via queryRetry and retryOnMount false (one 503 per session at most); integrations, projects/new/github and Fix settings show "GitHub is not set up on this server".
2. MFA redirect: api-client.ts redirects any 403 mfa_enrolment_required to /login/mfa-enrol (flow.ts mfaEnrolRedirectTarget; next in the fragment, same-origin only, no token; not from /login or /signup; once per page load).
3. login() and LoginResult removed from lib/auth-api.ts after grep showed no importer (LoginForm uses LoginRequestSchema, lib/auth/api.ts passwordStep is separate); no tests referenced it.

- tsc --noEmit: exit 0, no errors
- vitest run (whole web): 55 files, 737 passed, 0 failed (baseline 720; +17 tests in feature-off, ai/gate, api-client, auth-api, flow)
- scripts/check-no-inline-styles.mjs: OK
- eslint: 0 errors, 18 warnings (unused eslint-disable directives, pre-existing)
- Not run: next build (not allowed), real browser. Not verified against a live server.
