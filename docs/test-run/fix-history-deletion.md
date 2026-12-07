# fix-history-deletion

Privacy fix: deleting source also deletes history bundles and manifests; retention is scheduled; retention 0 has a safety net.

## Files changed or added
- apps/api/src/org-settings/deletion-internal.service.ts: spec lists upload, snapshot, history, manifest objects (kind field); result accepts missingKeys; snapshot marked deleted only when all three objects handled; audit entry carries counts.
- apps/api/src/org-settings/retention-sweeper.service.ts: sweepAll now lists orgs via retention_list_due_orgs, per-org isolation, caps (200 orgs, 50 projects per org, 4 min); sweepOrg handles retention 0 (1 hour safety net). setInterval removed.
- apps/api/src/retention/retention-scheduler.service.ts (new): BullMQ job scheduler, queue retention-sweep, id retention-sweep-daily, cron default 17 3 * * * UTC.
- apps/api/src/org-settings/org-settings.module.ts: registers the scheduler.
- apps/api/db/migrations/0036_retention_listing.sql (new, NOT applied).
- workers/audit-worker/src/jobs/delete-source.ts (+ delete-source.test.ts new): HeadObject probe, missing reported.
- docs/data-deletion.md (new), docs/test-run/CONTRACT-CHANGES.md (one line).

## Test counts
- apps/api `npx tsc --noEmit -p tsconfig.json`: 0 errors.
- apps/api `npx jest --runInBand src/org-settings src/retention`: 7 suites, 74 tests, 72 passed, 2 failed.
  The 2 failures are in org-settings.controller.spec.ts (RolesGuard no longer throws for role 'member' on updatePolicy and deleteSource). That file and the guard are not part of this change (the controller was not edited); needs the owner of the RBAC work.
  New or changed specs: retention/retention.spec.ts (14 tests: sweepAll 5, sweepOrg 3, scheduler 4 plus cron validation inside), deletion-internal.service.spec.ts (+3 tests, 2 updated).
- workers/audit-worker `npx vitest run src/jobs/delete-source`: 1 file, 4 tests, 4 passed.

## Not done / notes
- Migration 0036 was not run; the sweeper needs it applied (retention_list_due_orgs) before the scheduled job finds anything. Until then the job logs "listing failed" and does nothing.
- The history bundle row still has history_object_key set (a DB CHECK ties it to history_commit_count); has_history_bundle in the overview stays true after deletion. A column or nulling change needs a later migration.
- snapshot_manifests rows are kept (audit_app has no delete); the snapshot diff reader will find a missing object and must treat it as "no file list".
- Env vars RETENTION_SWEEP_CRON and RETENTION_SWEEP_ENABLED are read from process.env (env.schema.ts not owned).
