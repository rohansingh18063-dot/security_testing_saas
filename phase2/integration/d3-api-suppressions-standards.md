# d3-api-suppressions-standards (workstream D, API)

Copy every file under `phase2/apps/api/src/suppressions/` to `apps/api/src/suppressions/` (new folder, nothing overwritten).
Needs migrations 0016-0019 applied (0019 = suppressions + snapshot_manifests) and the shared files of d2 (see the NOTICE below).

## NOTICE for the integrator (shared files)
While staging, d3 wrote `phase2/packages/shared/src/{suppressions-api,standards-views,snapshot-diff}.ts` (+ `.test.ts`) and overwrote the first versions that d2 had staged (`write` collided). d3 then rebuilt them as a SUPERSET of everything `d2-shared-suppress-standards.md` promises (same export names: `suppressionMatches`, `suppressionExpiryProblem`, `RULE_IN_PATH_MAX_DAYS`, `PathGlobSchema`, `SuppressionListQuerySchema`, `STANDARD_COVERAGE` with exactly the coverage table of that note, `StandardsQuerySchema`, `SNAPSHOT_DIFF_NO_MANIFEST_MESSAGE`, `SnapshotDiffQuerySchema`, `snapshotDiffSummary`, `toSnapshotDiffResponse`, greatest-sha256-wins for duplicate paths). Two intentional differences: `StandardsViewResponse` is the wire shape the web (d4) reads; `SnapshotDiffResponse` carries BOTH `status` ('ok' | 'no_manifest' | 'unavailable') and `available` (the web reads `available` and shows `reason` text as is). `incremental.ts` (d2) was not touched. d2's own `*.test.ts` for these three files were replaced by d3's. Treat the staged files as the single version; d2 may diff if it kept copies.

## Shared barrel (`packages/shared/src/index.ts`)
Same four lines as the d2 note (`suppressions-api`, `standards-views`, `snapshot-diff`, `incremental`). Extra exports used by d3: `MAX_ACTIVE_SUPPRESSIONS_PER_PROJECT`, `MAX_BASELINE_FINDINGS`, `MAX_MANIFEST_ENTRIES`, `SnapshotManifestFileSchema`, `unavailableSnapshotDiff`, `mergeStandardsViews`, `isStandardKey`, `StandardsViewResponse`, `BaselinePreviewResponse`, `BaselineResponse`. Name check: none clash with the live barrel.

## Nest modules
1. `apps/api/src/app.module.ts`: import `SuppressionsModule` from `./suppressions/suppressions.module` and add it to `imports`, AFTER `FinishHooksModule` and `FindingsEngineModule` (it uses the global registry and `FindingsService`).
2. `apps/api/src/ingest/ingest.module.ts`: add `SnapshotManifestModule` (from `../suppressions/snapshot-manifest.module`) to `imports`.
3. GitHub module (phase2 `apps/api/src/github/github.module.ts`, owner a3): add the same `SnapshotManifestModule` import.
`SuppressionsModule` also re-exports `SnapshotManifestModule`, so importing either works. No circular import (neither imports IngestModule or GithubModule).

## Ingestion hook points: the manifests must be written by the live flows (edits to live files)
The manifest writer is `SnapshotManifestWriter.record(client, { orgId, snapshotId, files })`. It must be called INSIDE the ingest tenant transaction with that transaction's client, right after the snapshot row exists. It never throws and never rolls back the ingest (SAVEPOINT + log by error class); a snapshot without a manifest simply gets no diff ("no file list recorded").
- `apps/api/src/ingest/ingest.service.ts`:
  - constructor: add `private readonly manifests: SnapshotManifestWriter` (import from `../suppressions/snapshot-manifest.writer`); `ingest.service.spec.ts` constructs `IngestService(db, queue)`, so add a third stub `{ record: jest.fn().mockResolvedValue(true) }`.
  - in `applyAccepted`, after the `UPDATE projects SET last_snapshot_id ...` statement and before `await this.audit(...)`: `await this.manifests.record(client, { orgId, snapshotId, files: body.manifest?.files ?? [] });` (`body.manifest.files` holds `{ path, size, sha256 }` of every kept file; `slimManifest` only strips it from the `uploads.manifest` column, after this point). Guard: record only when `body.manifest?.files.length`, otherwise skip.
- GitHub ingest result: phase2 `apps/api/src/github/github-internal.service.ts`, method `recordResult`, directly after `const snapshotId = ins.rows[0]!.id;` and the `UPDATE projects ... last_snapshot_id` statement: same call with `body.manifest?.files`. Constructor gets the writer as a fifth argument (update `github-internal.service.spec.ts` `makeService`). Owner a3 should make this edit in its staged file.
- Object written: bucket `workspaces`, key `tenants/<org>/snapshots/<snapshotUuid>.files.json`, JSON array of `{path, sha256, size}` sorted by path (nothing else). The key is built only from validated UUIDs.
- Retention (0015 work): deleting a snapshot cascades the `snapshot_manifests` row, but the S3 object `<snapshotUuid>.files.json` must be deleted together with the snapshot object by the retention worker / source-deletion flow; add `snapshot_manifests.files_object_key` to its object list. An orphan (ingest rolled back after upload) is unreachable and covered by prefix cleanup.

## Finish hook
`apply-suppressions` (order 15; registers itself in `onModuleInit` with the global `AuditFinishHooksRegistry`, runs after promotion 10 and before checks/scores 20). Only touches findings of THIS audit that are `open` or `reopened` and match an active suppression (fingerprint, or ruleId + glob; expired and out-of-scope ones skipped). Writes a `finding_events` row (`accept_risk`, justification = the suppression's reason, payload `{from,to,auto:true,suppressionId,scope,auditId,expiresAt}`) BEFORE the status UPDATE (guard trigger 0010), sets `accepted_until` = the suppression's expiry (so promotion reopens it afterwards), and logs one `audit_log` row per suppression (`suppression.applied`, counts only). `acknowledged` findings are deliberately not touched. Idempotent.

## Endpoints (all under `/v1`, SessionGuard; owner AND member allowed; POST/DELETE covered by the global CsrfGuard)
| route | notes |
|---|---|
| `GET /suppressions?projectId=` | `{ suppressions: SuppressionDto[] }` (DTO also has `projectId`, `projectName`); status computed at read time |
| `POST /suppressions` | body per `SuppressionCreateRequestSchema`; scope `finding` takes `fingerprint`+`projectId` OR `findingId` (server resolves fingerprint and project; lets the UI avoid fingerprints); `created_by` from session; max 1000 active per project (409); audit_log `suppression.create` (no reason text). Takes effect at the NEXT audit finish: the UI must not promise an immediate status change |
| `DELETE /suppressions/:id` | does NOT delete: `expires_at = now()`; returns the updated DTO with 200 (web ignores the body); also sets `accepted_until = now()` on findings whose LATEST accept event is this suppression's, so the next audit reopens them; 404 unknown, 409 already ended |
| `GET /findings-baseline?auditId=` | the visible list (max 500 + `exceedsCap`) |
| `POST /findings-baseline` | `{ auditId, reason, expectedCount? }` -> `{ auditId, applied, skipped }`; each finding goes through `FindingsService.act(user, id, 'accept_risk', { justification: 'Baseline: <reason>' })` (own tx each; per-item `finding.accept_risk` audit_log rows) plus one `findings.baseline` summary row; >500 findings refused (400), `expectedCount` mismatch refused (409), unfinished audit 409. The web (d4) does not send `expectedCount` yet; sending the list length is recommended |
| `GET /security/standards?standard=&projectId=` | `StandardsViewResponse`; `projectId` optional (omitted = all projects merged conservatively); `asOf` null + empty `categories` when nothing was audited |
| `GET /projects/:id/snapshot-diff?base=&head=` | head defaults to `projects.last_snapshot_id`, base to the snapshot uploaded just before head; keys come from `snapshot_manifests` only |

Route order: all paths are static or have a literal suffix (`projects/:id/snapshot-diff` vs `projects/:id`, `projects/:id/uploads`; `findings-baseline`/`suppressions` vs `findings/:id` differ in the first segment; `security/standards` is static). Import order is irrelevant.

## Env, npm, queues, scopes, CI, menu, main.ts
- Env vars: none. npm dependencies: none (`pg` types, `zod`, nest, aws sdk already present). Queues/runners/worker-token scopes: none. Menu links and `IMPLEMENTED_MODULES` / `MODULE_CHECKS`: none from this part (the web links are in `d4-web-suppress-standards.md`). main.ts: nothing (no raw body, no extra middleware).
- CI: the API jest run picks up `src/suppressions/*.spec.ts`; the shared vitest run picks up the three `*.test.ts`.

## Behaviour decisions another part must know
- `standardsView` input: the API passes only modules that have `audit_modules.status = 'completed'` in the project's latest terminal audit AND are in `IMPLEMENTED_MODULES` (read at runtime from `@audit/shared`). Findings counted = the project's `open`/`acknowledged`/`reopened` findings (not accepted_risk), capped at 20000 per project (`findingsTruncated`).
- The API 2023 CWE map is small and ours (no official source): review before extending; the coverage table is the ONLY thing that makes a category "assessed".
- Suppression scope 'finding' may have no expiry (DB allows NULL); 'rule_in_path' must expire within 365 days (product default, not a legal figure; `RULE_IN_PATH_MAX_DAYS`). No "extend": the DB trigger only lets `expires_at` move earlier; create a new suppression instead.
- Glob grammar: only `*` (not across `/`) and `**` (across `/`; `**/` also matches zero folders); matching is a plain dynamic program (no regex), paths over 512 chars never match.
- Snapshot-diff answers `available: false` with a plain `reason` (and `reasonCode`) for: no earlier upload, no file list for either snapshot, unreadable list. Never an empty diff for those.

## Live files read and relied on
`apps/api/src/audits/finish-hooks/{audit-finish-hook,audit-finish-hooks.registry,finish-hooks.module}.ts`, `apps/api/src/findings/{findings.service,findings.mapper,findings-engine.module,findings-engine.types,findings-promotion.hook,promotion.service}.ts` (imports `FindingsService` and `SEVERITY_ORDER_SQL` by path; `FindingsEngineModule` must export `FindingsService`, as it does), `apps/api/src/ingest/{ingest.service,ingest.controller,ingest.dto}.ts`, `apps/api/src/security/{security.controller,security.service,security.module}.ts` (latest-terminal-audit query pattern), `apps/api/src/storage/{storage.service,storage.module}.ts` (`uploadStream`, `getObjectStream`, bucket `workspaces`), `apps/api/src/auth/*` (SessionGuard, CurrentUser, ZodValidationPipe), `apps/api/src/db/db.service.ts`, `apps/api/src/app.module.ts`, migrations 0006, 0007, 0010, 0011, phase2 migration 0019, `packages/shared/src/{standards,modules,finding-lifecycle,findings-engine-api,audit-state,ingest}.ts`.
