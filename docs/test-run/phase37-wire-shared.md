# Phase 3-7 wiring: shared package (integrator "shared")

No install, build or vitest run. One read-only `tsc --noEmit -p packages/shared` was run: clean after the fix below.

## Edited files
- packages/shared/src/index.ts: 21 barrel lines appended in plan order (llm first, then ai-context, ai-annotation, checks-3d, sandbox, remediation, github-write, live-targets, live-results, checks-5b, advisory, readiness, checks-6a, reports-pdf, sso, rbac, crypto-keys, billing, notifications, monitoring, compliance), `.js` suffix like the live barrel.
- packages/shared/src/crypto-keys.ts: `from './llm'` -> `'./llm.js'` (TS2835 under nodenext; the only suffix-less runtime import).
- packages/shared/src/checks.ts: imports and spreads T2_MODULE_CHECKS (02,11,19,20,12), MODULE_CHECKS_5B (07,08,15), MODULE_CHECKS_6A (14,17,18,'21': []). Module 12 gets tests_executed, tests_pass, coverage_measured (all mandatory:false) appended after the literal. Chosen: KEEP checks-3d/5b/6a.ts and import them (they also export T2_MODULE_IDS, T2_RULE_FOLDERS, LIVE_TOOL_CHECK, DTO shapes that are barrelled and used elsewhere); they only type-import checks.ts, so no runtime cycle. Nothing deleted.
- packages/shared/src/modules.ts: IMPLEMENTED_MODULES = 06,05,01,13,09,10,03,04 + 02,11,19,20,12 + 07,08 + 14,17,18,21. NOT 15 (it has only a live accessibility check and no static runner; plan.test already treats 15 as not implemented).
- packages/shared/src/plan.test.ts: IMPLEMENTED_MODULES literal updated (+ 15 absent assertion).
- packages/shared/src/checks.test.ts: new test with flags for 02,11,19,20,12,07,08,15,14,17,18 and the empty 21 entry (plannedChecksFor(['21']) = []).

## Duplicate export scan
Script over all 62 barrelled files (const/function/class/interface/type/enum and `export {}` forms): only AiConfidence and AiTriageSuggestion appear twice (ai-context + ai-annotation). ai-annotation re-exports the same binding (`export type {..}` of the import), which TS accepts for `export *`; tsc confirms. EVIDENCE_KINDS clash is already resolved in staging (VERIFICATION_EVIDENCE_KINDS). `export *` inside non-barrel files: none.

## Web / tsup dual build
New shared files import only zod and each other (no node:* / Buffer / process), so runtime values from the barrel are safe in the web bundle. Not built here.

## Open items / dependencies
- IMPLEMENTED_MODULES now makes the plan schedule 02,11,19,20,12,07,08,14,17,18,21. The worker integrator MUST register runners for all of them (t2 runners, createLiveRunners for 07/08, advisoryRunners for 14/17/18/21), else those modules error instead of being not_assessed.
- Module 07 is registry mode A with needsLiveTarget:false, so deep profile includes it; its live runner must return not_assessed without a lease. 08 is excluded from deep (needsLiveTarget).
- Profiles (PROFILES.standard/deep) untouched: STANDARD already lists 02,11,19,20,12; owner decision on 14/17/18/21 in standard.
- Module 21 has an empty check list: reports/coverage code that assumes at least one check per module should be re-read (api overview check-results is the API integrator's).
- packages/shared/src/auth.ts (7a mfa_enrolment_required branch) and audit-api.ts were NOT edited: 7a item belongs with the API login-gate decision; flagged for the API integrator.
- Line endings: not normalised.
