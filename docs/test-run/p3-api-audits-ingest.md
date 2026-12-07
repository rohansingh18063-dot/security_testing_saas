# p3: api audits / ingest / worker-auth / projects / storage / queue

Commands (in apps/api):
- `pnpm --filter @audit/api exec tsc --noEmit` : initially errors in my dirs (strict noUncheckedIndexedAccess, mock typing); now 0 errors in my dirs. Remaining errors are in other owners' dirs (db, org-settings, security).
- `npx jest src/audits src/ingest src/worker-auth src/projects src/storage src/queue` : first run 14/16 suites, 208/210 tests; after fixes all 16 suites pass (audits alone: 9 suites, 111 tests).

Fixes
- audits/audits.mapper.ts: moduleCounts cast (shared AuditSummaryDto infers moduleCounts as a ZodType, see below).
- audits/events/audit-events.service.ts, ingest/ingest.service.ts: `rows[0]!`.
- Specs typed/narrowed: audit-events.controller.spec, findings-internal.service.spec, ingest.service.spec, job-token.spec, uploads.service.spec.
- audit-events.controller.spec: 404 test checked a stale module-level `subscriber` from earlier tests; reset it at the start of that test (test bug).
- audits.service.spec: 'quick' profile now has only implemented modules (06,05,01,13), so no not_assessed rows exist; test uses 'standard' (test stale after sprint 6-12).

Reviewed, no change: finish-hooks SAVEPOINT names (`hook_<order>_<sanitized>` is a valid identifier, max 60 chars); worker scopes detect/audit/delete enforced in worker-token.ts; main.ts registers 5mb (findings) and 15mb (dependencies) express.json before the 1mb global parser, Nest default parsers register at init so ordering holds (not exercised by a running server).

Defect in package I do not own
- packages/shared/src/audit-api.ts:67: `z.record(...) as z.ZodType<Record<...>>` inside z.object makes `z.infer` return the ZodType itself for moduleCounts (AuditSummaryDto['moduleCounts'] is a ZodType). Consumers (overview, audit-compare in p4) will hit it. Fix suggestion: `.transform((v) => v as Record<AuditModuleStatus, number>)` and rebuild shared dist.

Not run: live HTTP/SSE/Postgres/MinIO integration (unit tests only).
