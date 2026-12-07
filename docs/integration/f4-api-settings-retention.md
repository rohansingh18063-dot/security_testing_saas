# f4-api-settings-retention (workstream F, API)

Files: `apps/api/src/org-settings/*` (OrgSettingsModule) and a surgical edit of `apps/api/src/worker-auth/worker-token.ts` (+ spec). Needs migration 0012 (owner db-reports-retention).

## app.module
- Import `OrgSettingsModule` from `./org-settings/org-settings.module`.

## Shared (must be exported from packages/shared/src/index.ts, from settings-api.ts)
- Values: `OrgPolicyUpdateRequestSchema`, `DeleteSourceRequestSchema`, `DELETION_QUEUE`.
- Types: `OrgPolicyDto`, `MemberDto`, `MembersResponse`, `AuditLogEntryDto`, `AuditLogListResponse`, `DeleteJobData`.
- Assumed shape: `OrgPolicyUpdateRequestSchema` is a partial of the `OrgPolicyDto` keys (camelCase) and validates `llmPolicy`, retention ranges, etc. The service refuses an update with no known field (400).

## Routes (under /v1)
Session routes (`SessionGuard`, `RolesGuard`): `GET org/policy`, `PUT org/policy` (owner), `GET org/members`, `GET audit-log` (any member), `GET audit-log/export.csv`, `POST projects/:id/delete-source` (owner, 202, body `{confirmName}`, returns `{deletionId, status:'queued'}`).
Worker routes (`WorkerTokenGuard`, `@SkipCsrf`, scope `delete`): `GET internal/deletions/:id/spec`, `POST internal/deletions/:id/result` (body `{status:'completed'|'failed', deletedKeys?: string[], error?: string}`).
- No clash with `GET org` (OrgsController) or `projects/:id` routes. Block `/v1/internal/*` at the proxy as for the others.

## Worker token
- `WorkerScope` is now `'detect' | 'audit' | 'delete'`; `WorkerTokenPayload` gains optional `deletionId` (UUID). A delete token is bound to one deletion: the controller returns 403 for another id. `detect` and `audit` behaviour unchanged.
- `DeletionQueueService` signs the token itself with `signWorkerToken({ orgId, scope: 'delete', deletionId })` (default TTL 2 h; BullMQ retries within that window).

## Env vars, npm deps, main.ts
- Env: none new (uses REDIS_URL and WORKER_TOKEN_SECRET). npm deps: none new (bullmq, ioredis, zod, pg already used by the API). main.ts: nothing.

## Queue
- `DeletionQueueService` owns its own BullMQ producer for `DELETION_QUEUE` because `QueueService` has no method for it. `QueueModule` is therefore not imported. The worker (owner worker-deletion) consumes `DELETION_QUEUE` with `DeleteJobData { deletionId, orgId, projectId, workerToken }`, and must fetch keys from the spec endpoint, delete S3 objects (`uploads`, `workspaces`), then POST the result with the same `x-worker-token` header.

## Behaviour notes (read before wiring the worker)
- Status flow follows the 0012 guard: spec fetch moves `queued -> running` (a `failed` row goes `failed -> queued -> running`). Result `completed` is believed only if no uploads/snapshots row of the project is left without `object_deleted_at`; otherwise the row becomes `failed`. A repeated result on a `completed` deletion is a no-op (no second audit row).
- Result `deletedKeys` are matched against the project's own rows; unknown keys match nothing. The API never builds a key or reads one from the job payload.
- audit_log rows: `policy.updated` (changed fields with from/to), `source.deletion_requested`, `source.deleted` (system actor), `audit_log.exported`. The audit-log API never returns `metadata`, `ip` or `user_agent`; the summary is built from action and target type only.
- Mode B and live scans: `modeBEnabled` / `liveScansEnabled` are stored but nothing in this version reads them to enable either feature.
- Open question for the product owner: audit-log read and CSV export are open to any org member (only the writes are owner-only). Restrict with `@Roles('owner')` on `list` and `exportCsv` if that is wanted.

## Retention sweeper: NOT scheduled (decision)
- `RetentionSweeperService.sweepOrg(orgId)` exists and is exported, but no timer runs it. It works under one tenant context; finding all orgs would need a cross-tenant SECURITY DEFINER function (none added here) or the migrator role. A later job should call `sweepOrg` per org id (for example a migrator-role cron that lists `organizations.id`).
- It requests a deletion for projects whose newest undeleted source is older than `source_retention_days`, with no active audit and no open deletion. `source_retention_days = 0` ("delete when an audit finishes") is skipped here; it belongs in the audit finish path and is not implemented by this part.

## Tests (written, not run)
`org-settings.controller.spec.ts` (owner-only routes via the real RolesGuard), `org-policy.service.spec.ts`, `source-deletion.service.spec.ts` (exact-name confirmation), `audit-log.service.spec.ts` (CSV formula injection, no metadata), `deletion-internal.service.spec.ts` (idempotency, transitions, token binding), and new cases in `worker-auth/worker-token.spec.ts`. They need `@audit/shared` to export the settings names above before they compile. A tenant-isolation test for `source_deletions` and `audit_log` belongs to the tests-reports-retention part.
