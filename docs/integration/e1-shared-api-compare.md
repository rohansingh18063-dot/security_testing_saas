# e1-shared-api-compare (workstream E, shared-compare + api-compare-history)

## Shared (packages/shared/src/index.ts)
- `export * from './compare-api.js';` Names: `COMPARE_ITEM_CAP`, `COMPARE_MODULE_ABSENT`, `AuditCompareQuerySchema`, types `AuditCompareQuery`, `AuditCompareCoverageChange`, `AuditCompareResponse` (grepped: no clashes). Imports `AuditSummaryDto` (audit-api) and `FindingSummaryDto` (findings-engine-api), so findings-engine-api.ts must be exported too.

## API
- `AuditCompareModule` from `apps/api/src/audit-compare/audit-compare.module.ts` into `app.module.ts` imports.
- Route `GET /v1/audit-compare?base=&head=` (global /v1 prefix; no static-route clash).
- Env vars: none. npm dependencies: none. main.ts: nothing. Worker, CI, web menu: nothing.

## Behaviour to know
- Errors: same id twice or bad query 400; either audit invisible (other org, missing) 404; different projects 400.
- new = occurrence in head, none in base, no `verified` finding_event created before head.created_at. regressed = same but WITH such an event. The two lists are disjoint (the contract text overlaps; this avoids double counting). unchangedCount = findings with occurrences in both.
- resolved = occurrence in base, none in head, and audit_modules.status = 'completed' for the finding's module in head.
- coverageChanges compare audit_modules.status per module; a module missing on one side uses `not_in_audit`. check_results is not read (contract is module level).
- Each list caps at 500 (fetches 501); `truncated` is true when any list was cut.
- Depends on workstream A tables (findings, finding_occurrences, finding_events, migration 0010) and on `containsLikelySecret` and `MODULE_REGISTRY` from shared. Unverified: runtime SQL was not run.
- The web part (history/compare page) should read the type from `@audit/shared`.
