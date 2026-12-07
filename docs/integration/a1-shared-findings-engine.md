# a1-shared-findings-engine (workstream A, shared files)

## Re-export from packages/shared/src/index.ts
Add (with the `.js` suffix like the other lines):
- `export * from './severity.js';`
- `export * from './fingerprint.js';`
- `export * from './standards.js';`
- `export * from './finding-lifecycle.js';`
- `export * from './findings-engine-api.js';`

Name-clash check done against packages/shared/src: no existing export shares a name. New names include
`SEVERITY_ORDER`, `RUBRIC_VERSION`, `Reachability`, `sha256Hex`, `parseCweNumber`, `ACTION_TARGET`,
`ACTIVE_FINDING_STATUSES`, `FindingAction`, `FindingActionSchema`, `FindingListResponse` (the older
`FindingsListResponse` in findings-api.ts is a different name). If another workstream exports one of these, prefix on the later one.

## Nest modules, env, npm, runners, web, CI
None for this part. No new dependencies: SHA-256 is pure TypeScript (the shared package is also bundled for the browser, so `node:crypto` is avoided).

## Facts other parts must know
- `computeSeverity`: base is the CVSS band when `cvssScore` is valid, else the scanner severity. KEV or EPSS >= 0.5 raises ONE step (once, even if both). Reachability `'unreachable'` lowers one step; `'unknown'`/null never adjusts and is listed in `unavailableSignals`. For module 05, missing cvss/epss/kev are also listed there. Confidence does NOT change severity (the score formula applies confidence factors). `RUBRIC_VERSION = '1.0.0'`.
- `fingerprintFinding` hashes `['fp1', moduleId, ruleId, normalised file, [ecosystem, name] lower-cased, occurrenceIndex]`. Line numbers are not an input. Paths are normalised to forward slashes without a leading `./`. The API must compute `occurrenceIndex` per (rule, file) in a stable order within one audit (e.g. by line ascending) so duplicates stay distinct. Module 05: pass `file` as the lockfile path only if the same package+CVE in two lockfiles should be separate findings; otherwise omit it.
- `canTransitionFinding(from, to, ctx)` table (the migration 0010 guard trigger must match):
  - open: acknowledged, accepted_risk (justification), false_positive (justification), verified_resolved (evidence)
  - acknowledged: accepted_risk (j), false_positive (j), verified_resolved (evidence), reopened
  - accepted_risk, false_positive, verified_resolved: reopened only
  - reopened: acknowledged, accepted_risk (j), false_positive (j), verified_resolved (evidence)
- `canApplyFindingAction(from, action, { hasJustification })` is the API check for manual actions; it forces `hasEvidence=false`, so verified_resolved can never come from a user. `ACTION_TARGET` maps action to status. `ACTIVE_FINDING_STATUSES` = open, acknowledged, reopened (use for open counts and verify-by-absence).
- `FindingListQuerySchema` coerces `limit`/`offset` from strings, is `.strict()` (unknown query keys are rejected), default limit 50.
- `FindingActionRequestSchema.expiresAt` accepts `YYYY-MM-DD` or an ISO datetime with offset; the API must convert a bare date to an end-of-day timestamp itself.
- `FindingDetailDto.severityBasis` uses the `SeverityBasis` type from severity.ts.
- `standardsForCwe` covers the common CWEs only (OWASP Top 10 2021); unmapped CWEs yield no tag.
