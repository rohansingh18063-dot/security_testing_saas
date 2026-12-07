# Phase 3-7 web (apps/web) test run

Commands (cwd apps/web): `pnpm typecheck`, `pnpm lint`, `pnpm test`, `node ../../scripts/check-no-inline-styles.mjs`, `pnpm build`; then `next start -p 3917` smoke (stopped afterwards).

## Final results
- typecheck: clean. lint: 0 errors, 16 warnings (unused eslint-disable no-control-regex directives, exhaustive-deps; non-blocking).
- vitest: 43 files, 623 tests pass (Phase 1-2 baseline 333; +290 new). check-no-inline-styles: OK. `next build`: OK, all new pages built (/ai, /advisory/*, /live-targets, /performance, /readiness, /remediation/*, /settings/{ai,billing,keys,monitoring,notifications,roles,security,sso,support-access}, /methodology, /status).
- Smoke (production server, no cookie): /methodology 200, /status 200, /readiness and /settings/sso 307 to /login?next=...; no style= attributes in /status HTML.
- CSP: middleware.ts unchanged and strict (nonce + strict-dynamic, style-src nonce; unsafe-eval dev only; no unsafe-inline). next.config.mjs has no unsafe-*. PUBLIC_PATHS and AppShell BARE_PATHS both include /methodology and /status.

## Fixes (all in apps/web)
- src/lib/live/types.ts: re-export LiveOptInRequest (opt-in.ts import failed).
- src/lib/ai/ai-api.ts (4 hooks), src/lib/enterprise/api.ts: useQuery<T, Error> so return types match UseQueryResult<T>.
- src/components/ai/ai-ui.test.tsx: fixture lacked required AiAnnotationDto fields (auditId, sections, suggestion, triageSuggestion, relatedFindingIds, groupKey, myFeedback).
- src/lib/ai/ai-lib.test.ts: unused `_drop` var replaced with delete.
- vitest.config.ts: added "@" alias to src (same as tsconfig paths); 5 suites could not load "@/..." imports.
- eslint.config.mjs: jsx-a11y/label-has-associated-control now has depth 5 (labels wrapping nested spans with text were false positives; text is still required).
- Unescaped quotes/apostrophes in JSX text escaped (&quot; &apos;) in settings/billing, monitoring, roles, sso pages and enterprise/OrgMfaPolicy.tsx.
- Test bugs fixed (not weakened): enterprise/logic.test.ts expected a daily cron to pass a 2880-minute minimum (code correctly rejects; test now asserts both the 1440 pass and the 2880 rejection); live-components.test.tsx "disabled" substring matched Tailwind `disabled:` classes, now matches the attribute.

## Remaining / notes for owner
- No real defects left in web. /settings/security keeps the account MFA panel plus the new OrgMfaPolicy (both rendered).
- Warnings only: stale `eslint-disable no-control-regex` in svg-sanitize.ts, ai/evidence.ts, ai/text.ts, remediation/diff.ts, guards.ts, and one jsx-a11y disable in a component (60:15); harmless, left alone.
- Not checked here: live authenticated rendering against the API (e2e).
- No contract changes.
