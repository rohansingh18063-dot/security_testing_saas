# phase37 api-b: advisory, readiness, reports-pdf, sso, rbac, crypto-keys, residency, billing, notifications, monitoring, compliance, support-access

## Commands and results
- `cd apps/api && npx tsc --noEmit -p tsconfig.json`: 0 errors in my directories. The only errors are 4 in `src/github-write/pr-body.ts` (lines 23-25, TS1161/TS1005/TS1127, unterminated regex literal). Not mine; the other owner must fix.
- `npx jest --runInBand advisory readiness reports-pdf sso rbac crypto-keys residency billing notifications monitoring compliance support-access` (env from .env): first run 9 suites failed to compile, final run **50 suites / 809 tests passed**.
- SQL prepared as audit_app against migrations 0029-0034 (`EXPLAIN (GENERIC_PLAN)`, which also checks privileges): all 181 static and constant-resolved SQL statements in my directories OK, 0 failures (one rbac statement with a conditional FOR UPDATE suffix was not auto-checked; its base form is identical to the checked one).
- Catalog check: every public table except schema_migrations has RLS ENABLE+FORCE. Advisory DB CHECKs present: `advisory_no_pass_without_evidence`, `advisory_14_never_failed`; readiness_verdicts `readiness_not_ready_with_blockers`, `readiness_ready_needs_assessment`; report_pdf_meta `nothing_assessed iff 0 assessed modules`, masking/limitations flags.
- Verified by tests: readiness property tests (3000 seeded runs each: never ready with a failed or not-assessed mandatory check, advisory pass without evidence counts as not assessed, org policy cannot lower tiers, order independence), PDF zero-assessed never reads clean and has no secret, key rotation / wrong-org AAD / shredded tenant, billing, SSO callback failures, RBAC escalation and last owner, support access expiry, webhook SSRF/HMAC, no secret in notification payloads.

## Defects fixed
Real:
1. packages/shared/src/readiness.ts: with equal outcome rank, `reasonCode` depended on fact order (property I5). Tie now broken by smaller reasonCode. Verdict unaffected. Logged in CONTRACT-CHANGES.md.
Test defects (tests were wrong, none weakened):
2. advisory-checks.spec, hypothesis-ai.spec, readiness.property.spec imported `vitest` (api uses jest): import removed.
3. readiness.property.spec: `expect(x, message)` is vitest-only (removed messages); local `key()` used `/` while engine uses `\u0000`; module 21 rules are ignored by design so excluded from the mandatory-tier assertion.
4. rbac.service.spec, sso-config.service.spec: `sqlOf` type lacked `params`. sso-config spec `build()` put default routes before per-test routes, so the plain-SELECT default matched `DELETE ... WHERE org_id` and faked rowCount 1 (per-test routes now first).
5. crypto-keys: MemoryKeyStore fixture `rotateTo`/`createFirst` lacked the optional actorId param of the KeyStore interface; llm-endpoint.guard.spec failing-DNS stub typed wrongly.
6. report-pdf-renderer.spec: invalid Confidence values ('high', 'low'; real ones are confirmed/likely/potential/fp_candidate); spread typing; the "no issues" assertion matched the limitations text that quotes the phrase, now asserts the findings-section sentence; truncation sentence is wrapped over several Tj operators, now joined before matching. reports-pdf.service.spec cast.

## Remaining / needs
- Nothing failing in my directories. `src/github-write/pr-body.ts` syntax error (above) belongs to another part.
- DB-behaviour of the CHECKs was confirmed from the catalog only; a row-level violation test needs seeded org/audit/project rows (BEFORE triggers fire first). tests/tenant-isolation/phase37-catalog.test.ts is the place for it.
