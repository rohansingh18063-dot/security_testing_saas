# Phase 2 wiring: shared package (integrator "shared")

No install, build or test was run (an install step follows). Only edits plus a name-collision script (node, read-only) over the barrel.

## Edited files
- packages/shared/src/index.ts: added barrel lines for github-api, ingest-rules, secrets-history, architecture-api, api-inventory-api, db-schema-api, suppressions-api, standards-views, snapshot-diff, incremental, sarif. Duplicate-export scan over every barrelled file (const/function/class/interface/type/enum and `export {}` forms): 0 clashes.
- packages/shared/src/checks.ts: entries for 09, 10, 03, 04 inlined into MODULE_CHECKS (same shape, ids and mandatory flags as the staged files). Deleted checks-phase2.ts and checks-phase2-c.ts (they were only copies of those objects; nothing imported them). Chosen over the spread so there is no import cycle and no second source of truth. The plan said to barrel `checks-phase2`; intentionally NOT done (MODULE_CHECKS_PHASE2_B/C no longer exist).
- packages/shared/src/checks.test.ts: added flag assertions for 09, 10, 03, 04.
- packages/shared/src/modules.ts: IMPLEMENTED_MODULES = 06,05,01,13,09,10,03,04. NOTE: this makes the plan builder schedule 09/10/03/04 immediately, so the worker runner registry (workers/audit-worker/src/runners/index.ts registry.set for 03,04,09,10) MUST be wired in the same change set, or those modules error instead of being not_assessed.
- packages/shared/src/plan.test.ts: expected IMPLEMENTED_MODULES list updated (test was asserting the Phase 1 list).
- packages/shared/src/audit-api.ts: (1) moduleCounts is now z.object with the 8 AuditModuleStatus keys, each a required non-negative int, so z.infer gives { pending..cancelled: number } = Record<AuditModuleStatus, number>. z.record(enum, ..) was rejected because zod 3.25 infers Partial<Record<..>>. Removed the now-unused AuditModuleStatus type import. (2) RunSpecSchema gained historyObjectKey (string|null, optional) and historyTruncated (boolean|null, optional) (a4 s5).
- packages/shared/src/projects.ts: optional SnapshotDto.commitSha/branch and ProjectDto.autoSync (+ matching zod schemas) per a3/a6 notes (additive, optional).
- Cast removal for moduleCounts: apps/api/src/audits/audits.mapper.ts (dropped `as unknown as AuditSummaryDto['moduleCounts']`); apps/web/src/components/history/history-helpers.ts (now `const c: Partial<Record<string, number>> = a.moduleCounts`, widening only); history-helpers.test.ts (fixtures now carry all 8 keys instead of `{}` / a cast).

## Open items
- FindingDetailDto.fingerprint (d4 "Hide this finding") not added: optional, not requested.
- Zod key set in moduleCounts duplicates AUDIT_MODULE_STATUSES by hand; a new status needs both edits (the type would flag the mapper).
- Not verified by tsc/vitest: all of the above, including that no barrel type name clashes with a non-`export`-keyword form I did not scan.
- Line endings: staged architecture-api.ts is LF, others CRLF; not normalised.
