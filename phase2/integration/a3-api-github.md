# a3-api-github integration (GithubModule)

Staged under `phase2/apps/api/src/github/` (copy the whole folder to `apps/api/src/github/`):
`github.module.ts`, `github.controller.ts`, `github.service.ts`, `github-sync.service.ts`, `github-app.client.ts`, `github.config.ts`, `github-mappers.ts`, `github-support.ts`, `state.service.ts`, `webhook.controller.ts`, `webhook.service.ts`, `github-internal.controller.ts`, `github-internal.service.ts`, and specs `state.service.spec.ts`, `github-app.client.spec.ts`, `webhook.service.spec.ts`, `github-internal.service.spec.ts`, `github.service.spec.ts` (written, NOT run).

Depends on a1 (`packages/shared/src/github-api.ts` + barrel export) and a2 (migration 0016). Nothing here compiles until a1 is exported from `@audit/shared`, the worker-token change below is applied and `QueueService.enqueueGithubIngest` exists.

## 1. Shared barrel
Nothing new from this part. Needs a1's `export * from './github-api.js';` (names used: ProjectFromGithubRequestSchema, SyncRequestSchema, CloneTokenRequestSchema, GithubIngestResultRequestSchema, isValidBranchName, isValidRepoFullName, firstLineOfMessage and the Github*Dto / CloneTokenResponse / SyncRequest / ProjectFromGithubRequest types). `ProjectDto` is the existing shared type.

## 2. Nest module (apps/api/src/app.module.ts)
`import { GithubModule } from './github/github.module';` and add `GithubModule` to `imports` (after `ProjectsModule`). The module imports DbModule, AuthModule, QueueModule, StorageModule itself.
Route order: no overlap with existing controllers. New routes: `GET github/install-url|callback|installations|repos`, `GET github/repos/:repoId/branches|commits`, `DELETE github/installations/:id`, `POST projects/from-github`, `POST projects/:id/sync`, `PATCH projects/:id/auto-sync`, `POST webhooks/github`, `POST internal/github/clone-token|ingest-result`. ProjectsController has only `POST projects`, `POST projects/:id/uploads` and GET `projects/:id...`, so `projects/from-github` is not shadowed.

## 3. main.ts (REQUIRED: raw body for the webhook)
Add BEFORE the line `app.useBodyParser('json', { limit: '1mb' });` (same ordering rule as the 5mb/15mb routes already there):
```ts
// GitHub signs the exact bytes, so this route must see the raw Buffer, not parsed JSON.
app.use('/v1/webhooks/github', express.raw({ type: '*/*', limit: '1mb' }));
```
Without it the webhook answers 500 "Webhook raw body is not configured" and processes nothing (fails closed). CORS needs no change (PATCH and DELETE are already allowed). The reverse proxy must NOT block `/v1/webhooks/github` but must keep blocking `/v1/internal/*`.

## 4. Env vars (apps/api/src/config/env.schema.ts, `.env.example`)
GithubModule reads `process.env` at call time (`github.config.ts`), so the API boots without them; the GitHub features fail with a plain 500 until set. Suggested zod entries (all optional together, i.e. integration disabled when unset; the superRefine should require all-or-none and add the two secrets to the "must differ from other secrets" check against SESSION_SECRET, INGEST_JOB_SECRET, WORKER_TOKEN_SECRET, REPORT_URL_SECRET):

| name | rule | fake example |
|---|---|---|
| GITHUB_APP_ID | digits | 123456 |
| GITHUB_APP_SLUG | `[A-Za-z0-9-]{1,100}` | example-audit-app |
| GITHUB_APP_PRIVATE_KEY | PEM, may contain literal `\n` | `-----BEGIN RSA PRIVATE KEY-----\nFAKE\n-----END RSA PRIVATE KEY-----` |
| GITHUB_WEBHOOK_SECRET | min 32 chars | fake-webhook-secret-0000000000000000 |
| GITHUB_STATE_SECRET | min 32 chars | fake-state-secret-00000000000000000 |
| GITHUB_API_BASE | https URL, default `https://api.github.com` (http allowed only for localhost AND NODE_ENV=test) | https://api.github.com |

Also used: `WEB_ORIGIN` (existing) for the callback redirect to `${WEB_ORIGIN}/integrations?github=linked` or `?github=error&reason=<forbidden|invalid_state|invalid_installation|not_found|conflict|github_error>` (fixed codes, nothing echoed). The GitHub App's "Setup URL" must be `<API public URL>/v1/github/callback`, its webhook URL `<API public URL>/v1/webhooks/github`, webhook secret = GITHUB_WEBHOOK_SECRET. Tell the web owner (a6) to map the `reason` codes to plain-language text.

## 5. npm dependencies
None (node:crypto, global fetch, zod/pg already present).

## 6. Worker token: scope 'github' bound to a project (`apps/api/src/worker-auth/worker-token.ts`, worker-token.spec.ts)
Exact change:
1. `export type WorkerScope = 'detect' | 'audit' | 'delete' | 'github';`
2. `WorkerTokenPayload` gets `projectId?: string;`
3. `signWorkerToken`: accept scope `'github'` in the scope check; `if (payload.projectId !== undefined && !UUID_RE.test(payload.projectId)) throw new Error('projectId must be a UUID');`; `if (payload.scope === 'github' && payload.projectId === undefined) throw new Error('github tokens need a projectId');`; `if (payload.projectId !== undefined) body.projectId = payload.projectId;`
4. `verifyWorkerToken`: add `projectId?: unknown` to the `d` type; in the validity condition add `(d.scope !== 'detect' && d.scope !== 'audit' && d.scope !== 'delete' && d.scope !== 'github')` (replace the existing scope clause) and `(d.projectId !== undefined && (typeof d.projectId !== 'string' || !UUID_RE.test(d.projectId)))`; copy `if (d.projectId !== undefined) out.projectId = d.projectId as string;`.
5. Update the header comment (routes list) and add spec cases: github token round-trips with projectId; github token refused on audit/detect/delete routes and vice versa; signing github without projectId throws.
`WorkerTokenGuard` needs no change. `github-internal.controller.ts` additionally requires `req.worker.projectId === body.projectId` (a missing binding is refused), reading it through a widened type so it compiles before and after.

## 7. QueueService (`apps/api/src/queue/queue.service.ts`)
```ts
import { AUDIT_RUN_QUEUE, DETECT_QUEUE, GITHUB_INGEST_QUEUE, INGEST_QUEUE } from '@audit/shared';
import type { AuditRunJobData, DetectJobData, GithubIngestJobData, IngestJobData } from '@audit/shared';
// field
private readonly githubIngestQueue: Queue<GithubIngestJobData>;
// constructor
this.githubIngestQueue = new Queue<GithubIngestJobData>(GITHUB_INGEST_QUEUE, { connection: this.connection });
// new method
/**
 * One GitHub download. Carries ids and a short-lived scope-'github' worker token bound to the project; the clone
 * token is NOT in the job (the worker fetches it from the API right before cloning).
 * jobId has a 5 minute bucket: it collapses a double click / push storm for the same commit, but a failed or
 * finished job does not block a retry later. (BullMQ custom job ids must not contain ':'.)
 */
async enqueueGithubIngest(job: {
  projectId: string; orgId: string; installationId: string; repoFullName: string; commitSha: string; wantHistory?: boolean;
}): Promise<void> {
  const workerToken = signWorkerToken({ orgId: job.orgId, scope: 'github', projectId: job.projectId });
  const data: GithubIngestJobData = { ...job, workerToken };
  const bucket = Math.floor(Date.now() / 300_000);
  await this.githubIngestQueue.add('github-ingest', data, { jobId: `${job.projectId}-${job.commitSha}-${bucket}`, ...JOB_OPTIONS });
}
// onModuleDestroy: add  await this.githubIngestQueue.close();
```
`installationId` in the job is OUR installation row uuid (the worker does not need GitHub's id; `clone-token` takes only `projectId`). Add the new queue to `queue.service.spec.ts` (job carries a github-scope token; jobId format).

## 8. Runner/worker registrations
None in this part. Contract for owner a4 (worker `github-ingest` job): header `x-worker-token: <job.workerToken>`; `POST /v1/internal/github/clone-token {projectId}` returns `{token, expiresAt}` (200, `Cache-Control: no-store`; the token is contents:read on that one repository, never log it or put it in a URL); `POST /v1/internal/github/ingest-result` returns 204. Result rules enforced by the API: `snapshot.objectKey` must match `tenants/<org>/snapshots/<uuid>.tar.gz`, `history.bundleObjectKey` must match `tenants/<org>/snapshots/<uuid>.history.bundle` (both are 400 otherwise); `history` is only allowed with `accepted`. `branch` is not in the result body: the API records the project's tracked branch (`projects.default_branch`, set at project creation or by a sync that names a branch). Replays are no-ops (accepted: a live snapshot for (project, commit) exists; rejected/error: same audit row within 1 hour). After a NEW snapshot the API enqueues stack detection on the existing detect queue (like the ZIP ingest). A rejected or failed ingest is recorded only as `audit_log` rows (`github.ingest_rejected` / `github.ingest_failed`, code + 500 chars); there is no table for the user to see sync failures (gap, see 12).

## 9. Public endpoints (for the web owner a6)
Wrappers (the contract only fixed the DTOs): `GET github/install-url` -> `{ url }`; `GET github/installations` -> `{ installations: GithubInstallationDto[] }`; `GET github/repos?installationId=` -> `{ repos: GithubRepoDto[], truncated }` (max 1000, cached into `github_repos` as a side effect); `GET github/repos/:repoId/branches?installationId=` -> `{ branches, truncated }` (max 300, default branch first); `GET github/repos/:repoId/commits?installationId=&branch=` -> `{ commits }` (30, newest first, `no-store`); `POST projects/from-github` -> `ProjectDto` (name = `owner/repo` cut to 80; 409 `project_name_taken` if it exists); `POST projects/:id/sync` (202) -> `{ projectId, branch, commitSha, status: 'queued' | 'up_to_date' }` (`up_to_date` = a snapshot for that commit already exists, nothing queued); `PATCH projects/:id/auto-sync` body `{ enabled: boolean }` (the web client sends `enabled`; `{ autoSync }` is also accepted) -> `{ projectId, autoSync }`; `DELETE github/installations/:id` -> 204. Ids: installation id = OUR row uuid; repo id = GitHub's numeric id as a digit string. Errors from GitHub are mapped to 4xx with codes `github_access_denied`, `github_suspended`, `github_rate_limited`, `github_unavailable` (the global filter would hide any 5xx body). Install-url, callback and unlink are OWNER only (members get 403; deviation: the contract named owner only for unlink). Sync and auto-sync are open to members.
`ProjectDto` (`GET /projects`, `/projects/:id`) does NOT yet expose commit sha, branch, auto-sync or "pinned" info; ProjectsService/mappers (live files) need `s.commit_sha`, `s.branch`, `p.auto_sync` added to PROJECT_SELECT/ProjectRow/toProjectDto and the shared `SnapshotDto`/`ProjectDto` extended (optional fields). Owner of that edit: integrator with a1/a6.

## 10. Web menu, CI, IMPLEMENTED_MODULES, MODULE_CHECKS
None for this part. CI: the API unit-test job picks up the new `*.spec.ts` automatically; tenant-isolation job must run 0016 (a2/a7).

## 11. Live files read and relied on
`apps/api/src/{app.module.ts,main.ts}`, `config/env.schema.ts`, `auth/{session.guard,roles.guard,roles.decorator,current-user.decorator,skip-csrf.decorator,csrf.guard,zod.pipe,auth.types,auth.module,index}.ts`, `db/db.service.ts`, `ingest/{ingest.service,ingest.controller,ingest.module,ingest.dto,job-token}.ts` (pattern for idempotent results), `worker-auth/*`, `queue/{queue.service,queue.module}.ts`, `projects/{projects.controller,projects.service,projects.mappers,projects.module,projects.dto}.ts`, `audits/internal/audit-internal.controller.ts` (token binding pattern), `common/http-exception.filter.ts`, `storage/storage.service.ts`, `packages/shared/src/{ingest,projects,index}.ts`, migrations 0002, 0006; phase2: `packages/shared/src/github-api.ts`, `apps/api/db/migrations/0016_github.sql`, `apps/web/src/lib/github-api.ts`.

## 12. Assumptions, risks and open points
- **Installation ownership is not proven (security).** The callback proves the owner's session started the flow (signed state bound to user + org, 10 min) and that the installation exists (App JWT lookup), but NOT that this person controls the GitHub account that owns it; `installation_id` values are small integers. Implemented mitigation: owner-only, and an installation already linked by another org is refused (`conflict`, via `github_webhook_find_org`), i.e. first link wins. Residual risk: an attacker org that links a victim's installation first can browse and ingest the victim's repositories. Proper fix (not built, needs GitHub OAuth client id/secret): enable "Request user authorization (OAuth) during installation" and verify with the user token (`GET /user/installations`) before linking. Needs a decision before production. 0016 allows the same installation in several orgs (unique per org only), so webhooks fan out to every linked org; consider a global unique index together with this fix.
- State is not single-use (no nonce store); replay by the same user inside 10 minutes only repeats an idempotent upsert.
- Webhook dedupe records the delivery id BEFORE processing; a processing crash makes a manual GitHub redelivery look like a duplicate (handlers are idempotent; a user can press Sync). `github_webhook_purge` is not scheduled.
- Webhook payload cap is 1 MB via `express.raw`; a larger push delivery is rejected with 413 (GitHub's own cap is higher; unverified).
- Push auto-sync follows `coalesce(projects.default_branch, repo default branch)` and ignores tags, deletions and suspended installations; `new_permissions_accepted`, `suspend`, `unsuspend`, `deleted` installation events are handled; `installation_repositories` is ignored (repo list is fetched live).
- GitHub API details (endpoints `/app/installations/{id}`, `/access_tokens` with `repository_ids` + `permissions`, `/installation/repositories`, `/repos/{o}/{r}/branches|commits|commits/{sha}|git/ref/heads/{branch}`, API version header 2022-11-28, 422 when a requested permission was not granted, implicit metadata:read on the clone token, ref lookup for branch names containing '/') are written from memory and NOT verified against live GitHub; verify in the first real run. Branch names are limited by a1's strict validator (no spaces/unicode edge cases).
- Browse tokens request `metadata:read` + `contents:read` (never write). If an App was created without contents:read the UI calls fail with `github_access_denied`.
- A pinned `commitSha` is checked with `GET /repos/{o}/{r}/commits/{sha}`; GitHub's fork-network object sharing means that call can succeed for a commit that is not on any branch of this repo (documented GitHub behaviour as remembered, unverified); acceptable for a read-only token on the user's own repository.
- No rate limiting on sync/browse endpoints (no limiter exists in the API); one GitHub token is minted per browse call (no cache).
- Sync failures are invisible to the user (no table); suggest the web show "last sync requested" from `audit_log` or add a `github_sync_runs` table later.
- D (snapshot diff / incremental) needs the per-file manifest of GitHub snapshots: `body.manifest.files` arrives in ingest-result but is not stored here (`snapshot_manifests`, migration 0019, is D's). D's d3 should add a call from `GithubInternalService.applyAccepted` (inside the same transaction) to store it, or this file is edited by the integrator.
- Audit action names added (free text column): `github.installation_linked|unlinked|suspended|unsuspended`, `github.sync_requested`, `github.clone_token_issued`, `github.snapshot_created`, `github.ingest_rejected`, `github.ingest_failed`, `project.created` (source github), `project.auto_sync_changed`. The org-settings audit-log view may need display labels for them.
- Source deletion / retention (live `org-settings`) must also delete `snapshots.history_object_key` objects (a2 note) and skip `snapshots.upload_id IS NULL` assumptions.
- Tests not run. `jest.spyOn(globalThis, 'fetch')` requires Node 20 (project `.nvmrc` should already be 20).
