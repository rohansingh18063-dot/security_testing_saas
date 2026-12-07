# phase37 part t1: apps/api src/llm, src/ai, src/t2

## Commands and results
- Docker engine was down at start; waited for it, services audit-postgres-1/redis/rustfs came up. Migrations 0021-0034 already applied (migrate: "database is up to date").
- `pnpm --filter @audit/api exec tsc --noEmit`: 0 errors in src/llm, src/ai, src/t2 (first run had 22).
- `npx jest --runInBand src/llm src/ai src/t2` (apps/api): first run 9 suites failed (type errors) + 4 tests failed. Final: 18 suites, 358 tests, all passed.
- eslint on the three dirs: 0 errors, 0 warnings.
- SQL PREPARE as audit_app on the real schema: 35 SQL strings extracted from llm/ai/t2 sources, 35 prepared OK, 0 failed (script in session scratchpad, prep.cjs).

## Fixes (real defects)
1. ai.controller.ts / ai-internal.controller.ts: class-level `@Header(...)` is a method decorator (TS1238/1270, would not compile). Replaced with new `NoStoreInterceptor` (src/ai/no-store.interceptor.ts).
2. redactor.ts: `credential_value` rule matched the word SECRET inside earlier placeholders (`<SECRET:aws_access_key#1>` became `<SECRET:<SECRET:credential_value#1>`), corrupting numbering and over-counting redactions (2 gateway tests + 1 redactor test failed). Added `(?<!<)` lookbehind.
3. ai-output.validator.ts, ai-triage.service.ts: strict-null type errors (fence group, SEVERITY_RANK lookup, union narrowing of `prep`).
4. src/ai AiEnabledGuard answered 409 while off; invariant and web expect 503 ai_disabled. Customer route now 503; internal worker routes use new AiWorkerEnabledGuard (409, worker relies on 4xx + code to stop). Logged in CONTRACT-CHANGES.md.
5. prompt-safety.ts detectInjection: now scans NFKC-normalised text with zero-width/bidi characters removed (unicode-trick corpus entries were missed).
6. Tests fixed (wrong tests, not weakened): ai-settings.service.spec 'refuses a tier...' used an inline mock with no settings row (TypeError before the policy check) -> shared mock with injected config; noUncheckedIndexedAccess typing in 4 specs; llm.config.spec lint.
7. New: src/ai/injection-corpus.spec.ts (102 tests) runs fixtures/injection-corpus through untrusted-block wrapping, redaction, and the output validators (no severity/status/outcome key can come out; all 15 hostile outputs rejected; screen flags >50% of must_flag files as a backstop; strict screen is the worker's).

## Invariants verified (by tests that now pass)
- Tier enforcement incl. zdr_only no fallback, standard needs acceptance, byok key by reference; redaction before provider with fake secrets/PII not present in request captured by injected fake HttpClient; budget hard stop (audit, monthly, cost, zero = no spend); cache hit = no provider call, zero cost; feature off: guard 503 ai_disabled, gateway throws ai_disabled touching nothing; ai-immutability spec: AI code only writes ai tables (never findings/check_results); LlmResult has no severity/status field.

## Not verified / for others
- Not exercised against a live DB beyond PREPARE (unit tests use mocks); no real provider called.
- Errors seen in other owners' dirs at my tsc runs: github-write/pr-body.ts syntax error (gone on rerun), audits/audits.module.ts(15) duplicate property, crypto-keys specs (llm-endpoint.guard.spec 85, tenant-key.service.spec 90-249 signature mismatches), github-write specs (delivery 236-274, remediation-patch-source 74/105), rbac.service.spec 93, advisory specs import 'vitest' (not installed for api jest).
- t2/ has only mapper spec; controller/scope service have no tests.
