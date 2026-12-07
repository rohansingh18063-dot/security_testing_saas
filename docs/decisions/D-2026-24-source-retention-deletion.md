# D-2026-24: Source retention and "Delete source now"

Status: Proposed - owner to confirm

```
Decision ID: D-2026-24
Date: 2026-12-01
Decision:
  1. Org policy has source_retention_days (default 30, 0 or more) and report_retention_days
     (default 90, 1 or more), stored in org_policies (migration 0012).
  2. "Delete source now" is owner-only and needs a TYPED CONFIRMATION: the request body carries
     confirmName, which must equal the project name exactly. The API answers 202 and queues a
     deletion (source_deletions, status queued). One active request per project (a unique index);
     a second request answers 409.
  3. The deletion runs in the worker. The worker holds a token scoped to 'delete' and bound to one
     deletion id. It fetches the object keys from the spec endpoint (the API reads them from its own
     rows), deletes the objects (uploads, workspaces), and posts a result. The API never builds a key
     and never trusts a key from a job payload or a result body.
  4. object_deleted_at: on a completed deletion the API sets snapshots.object_deleted_at and
     uploads.object_deleted_at for the project (set-once). A completed result is believed only if no
     uploads or snapshots row of the project is left without it; otherwise the deletion becomes
     failed.
  5. What is KEPT: the project, audits, findings, scores, reports (until their own expiry), the audit
     log and the snapshot content hash. Only the stored source objects are removed. Findings keep
     masked evidence only. Deleted source cannot be re-scanned.
  6. Audit log rows: policy.updated, source.deletion_requested, source.deleted (system actor),
     audit_log.exported. The API never returns metadata, ip or user_agent from the audit log.
  7. Retention sweeper: RetentionSweeperService.sweepOrg(orgId) requests deletions for projects whose
     newest undeleted source is older than source_retention_days, with no active audit and no open
     deletion. It is NOT scheduled in this version (it needs a cross-tenant way to list orgs).
     source_retention_days = 0 ("delete when an audit finishes") is not implemented.
  8. Expired report rows cannot be deleted by audit_app (SELECT and INSERT only). The API hides them;
     object removal is the sweeper's job; row removal needs a migrator path, or the rows stay.
Options considered:
  - A. Queue plus worker with a deletion-bound token (chosen): same trust model as other worker jobs.
  - B. Delete inside the API request: simpler, but long S3 work in a request and no retry.
  - C. Delete everything including findings: rejected, the audit trail must survive.
  - D. Confirm with a checkbox: rejected, typing the name prevents misclicks.
Evidence (links to docs/spikes/reports):
  - docs/05, docs/14 Sprint 11, docs/integration/f2, f4, f6, f7
  - apps/api/src/org-settings, migration 0012, packages/shared/src/settings-api.ts
  - Nothing run yet. The worker consumer of DELETION_QUEUE (workers/audit-worker/src/jobs/delete-source.ts,
    registered in main.ts) was added after docs/integration/INTEGRATION-LOG-worker.md was written; it has
    never been run.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - If the audit worker is not running, a queued deletion stays queued.
  - Open question: audit-log read and CSV export are open to any member; restrict to owners if wanted.
  - Mode B and live-scan flags are stored but nothing reads them.
  - Deleting source does not remove copies in backups; say so in customer terms (legal review).
Review date: 2027-01-15
```
