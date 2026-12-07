# D-2026-11: Audit orchestration, state machines, retries, timeouts, cancel

Status: Proposed - owner to confirm

```
Decision ID: D-2026-11
Date: 2026-11-30
Decision:
  1. The orchestrator lives in the control plane (the API). The API owns all audit state in Postgres.
     Host workers (workers/audit-worker) are stateless: they take a job from a queue, ask the API
     for a run-spec, run modules, and report each step back over HTTP. Queues: 'detect' and
     'audit-run' (BullMQ on Redis).
  2. Workers have no database credentials. They authenticate to the API with a signed worker token
     carried in the job (header x-worker-token). The token is HMAC-SHA256 over a payload with
     typ 'worker', a scope ('detect' or 'audit'), orgId, the auditId or snapshotId and an expiry,
     using WORKER_TOKEN_SECRET (min 32 chars, no default). The ingest job token cannot be replayed
     here because scope and typ differ. Every internal write runs through
     DbService.withTenant with the token's orgId, so RLS still applies to worker-originated writes.
     Reason: a compromised worker (it runs scanners over untrusted code) can then only act on one
     audit in one org until the token expires, instead of reading every tenant's rows.
  3. Audit state machine: created -> queued -> running -> completed | completed_partial | failed |
     cancelled. created, queued and running may go to cancelled; queued may go to failed. Terminal
     states are immutable.
  4. Module state machine: pending -> running -> completed | not_assessed | not_applicable | error |
     skipped | cancelled. pending may go directly to a terminal state (the API does this at
     creation for modules the plan says will not run). running -> pending is allowed for retry only.
     Terminal states are immutable. The same tables are enforced twice: canTransitionAudit and
     canTransitionModule in @audit/shared, and BEFORE UPDATE guard triggers in Postgres (which also
     freeze org_id, project_id and snapshot_id). The API check gives a clean error; the trigger
     protects against a bug or a second writer.
  5. Final status (computeFinalStatus): 'cancelled' if cancel was requested and any module is
     cancelled or still pending; 'failed' if orchestration failed; 'completed' only when every
     module is completed or not_applicable; anything else is 'completed_partial'. See D-2026-12.
  6. Retry only for infrastructure errors. ErrorKind is 'infra' | 'tool' | 'timeout'. Only 'infra'
     retries (RETRY: max 3 attempts, backoff 5 s, 15 s, 45 s). A tool error means the scanner
     answered badly or crashed on this input; running it again gives the same answer and hides the
     failure. A timeout is reported as a timeout, never retried silently. After the last attempt
     the module is 'error' and the audit is completed_partial; nothing is shown as passed.
  7. Timeouts (AUDIT_DEFAULTS): module 900 s, audit 3600 s, heartbeat every 10 s, heartbeat
     considered lost after 60 s. Env overrides: AUDIT_MODULE_TIMEOUT_SECONDS,
     AUDIT_TIMEOUT_SECONDS, HEARTBEAT_TIMEOUT_SECONDS. The worker enforces the module timeout with
     an AbortSignal; audits.deadline_at is set at creation for the audit timeout.
  8. Reconciler: a periodic API job (not the worker) calls two read-only SECURITY DEFINER
     functions, audit_find_stale_modules(timeout) (running modules whose heartbeat_at is too old)
     and audit_find_overdue_audits() (non-terminal audits past deadline_at). They return only
     (org_id, audit_id, module_id), have a fixed search_path, are REVOKEd from PUBLIC and granted to
     audit_app. For each row the API then acts inside withTenant for that org (mark the module
     error with kind 'timeout' or 'infra', or fail/finish the audit). The functions never write,
     so the cross-tenant surface is a list of ids.
  9. Cancel: POST /v1/audits/:id/cancel is idempotent. It sets cancel_requested and appends
     audit.cancel_requested. If the audit is still queued, pending modules become cancelled and the
     audit becomes cancelled at once. If running, the worker learns of it from the
     cancelRequested field in every status and heartbeat response, aborts the current module via
     its AbortSignal, reports it cancelled, and calls finish. Modules that already finished keep
     their result.
  10. Module concurrency is 1 per audit in Phase 1.
Options considered:
  - A. Control-plane orchestrator, stateless workers over signed HTTP (chosen).
  - B. Workers read and write Postgres directly: fewer hops, but gives scanner hosts database
    credentials. Rejected (Doc 05 trust zones).
  - C. A workflow engine (Temporal and similar): strong retry and timers, but a new service for a
    solo build. Revisit if audit logic grows (D-2026-04).
  - D. Retry every error: hides deterministic scanner failures and wastes time. Rejected.
  - E. State kept only in the BullMQ job: lost on Redis flush, no history for the UI. Rejected;
    Postgres is the source of truth, the queue only triggers work.
Evidence (links to docs/spikes/reports):
  - docs/04 section 5 (audit lifecycle), docs/06 (schema), docs/07 (API), docs/14 Sprint 3
  - apps/api/db/migrations/0007_audits.sql, packages/shared/src/audit-state.ts,
    apps/api/src/worker-auth/worker-token.ts, apps/api/src/audits
  - Nothing run yet (docs/sprint-3-status.md). Backoff and timeout values are provisional.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - /v1/internal/* must be unreachable from the internet (network rule); the token is a second
    layer, not the only one.
  - The reconciler needs a scheduler in the API process; with several API instances it would run
    more than once. Updates are guarded by the transition rules, so repeats are harmless but wasteful.
  - Worker token TTL has to cover the longest audit; a long audit needs a refresh path. Not built.
  - Update docs/04 section 5 if the owner changes retry or timeout numbers.
Review date: 2027-01-15
```
