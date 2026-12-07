# Integration note: 4c-github-write (Phase 4, GitHub write scope)

Everything below is for the integrator. Nothing outside `phase37/` was touched. Nothing was run.

## Staged files (copy to the same path without `phase37/`)
- `packages/shared/src/github-write.ts`
- `apps/api/db/migrations/0025_github_write_prs.sql`
- `apps/api/src/github-write/*` (module, controller, 3 services, client, guards, config, audit helper, PR body builder, 4b port, 6 specs)
- `docs/github-write-scope.md`

## Shared barrel (`packages/shared/src/index.ts`)
Add: `export * from './github-write.js';`
New names: `GITHUB_WRITE_BRANCH_PREFIX, isAuditFixBranchName, buildFixBranchName, isProtectedBranchName, PR_STATUSES, PrStatusSchema, PrStatus, PR_STATUS_LABEL, PatchOriginSchema, PatchOrigin, prDisclosure, WRITE_ACK_VERSION, WRITE_ACK_TEXT, WriteOptInStateSchema, GithubWriteStatusDtoSchema, WriteOptInRequestSchema, WriteInstallationRefSchema, CreatePullRequestRequestSchema, RemediationPrDtoSchema, WRITE_REFUSAL_CODES, WRITE_LIMITS` plus their types. Check for name clashes with 4b (`PatchOrigin`, `PrStatus` are the likeliest); if 4b already exports an origin type, alias one.

> REVIEW FIX (Phase 4 review): `PatchOrigin` / `PatchOriginSchema` in `github-write.ts` were renamed `WritePatchOrigin` / `WritePatchOriginSchema` because 4b's `remediation.ts` exports `PatchOrigin` (duplicate `export *` name). Ignore the old names in the list above. Branch names are `audit/fix-<12 hex>` (4c owns branch creation; 4b's note wording `audit-fix/<finding>-<shortid>` is superseded).

## Nest wiring (`apps/api/src/app.module.ts`)
1. Import `GithubWriteModule` (from `./github-write/github-write.module`).
2. **Mandatory:** provide 4b's implementations of two tokens defined in `github-write/approved-patch.port.ts`:
   - `APPROVED_PATCH_SOURCE` -> `ApprovedPatchSource.load(client, orgId, patchId): Promise<ApprovedPatch | null>`. Must run on the given tenant client, return the patch with its REAL status, return the recorded approval (`userId`, `displayName`, `approvedAt`), the file list AFTER the diff is applied to the audited commit (`action`, full UTF-8 `content`, `mode` of existing files if known), `baseCommitSha` (the audited commit), `touchesCiPaths`, `origin` (`ai` | `template`), finding ids and rule ids, evidence refs (file, lines, snippetHash only, no snippet text), and the verification state.
   - `REMEDIATION_STATE_SINK` (optional but needed so the UI follows merges) -> `onPrOutcome` and `onDelivery`. A merge must set something like "merged, awaiting re-scan", never a resolved finding status.
   Easiest: 4b's module exports both tokens and `GithubWriteModule` imports it; or give `GithubWriteModule` a `register({ source, sink })` dynamic wrapper. The module will fail to boot without `APPROVED_PATCH_SOURCE` (intentional: no patch source, no writes).
3. `GithubWriteModule` lists the live `GithubAppClient` as its own provider (the live `GithubModule` does not export it; the class is stateless).

## Live-file edit: webhook dispatch (`apps/api/src/github/webhook.service.ts`)
Three small edits, nothing else:
- constructor: add `@Optional() private readonly write?: GithubWriteWebhookService`;
- in `handle`'s `switch (event)`: `case 'pull_request': return this.write ? this.write.handlePullRequest(payload, delivery) : { status: 'ignored', detail: 'write scope not installed' };`
- `GithubModule` imports `GithubWriteModule` (it exports `GithubWriteWebhookService`). No circular import: `GithubWriteModule` does not import `GithubModule`.
The return shape `{ status: 'processed' | 'ignored', detail? }` is compatible with `WebhookOutcome`. HMAC verification and delivery dedupe stay in the live service; the new handler never sees an unauthenticated request.
Also subscribe the GitHub App to the **Pull request** event (App settings).

## Env (`apps/api/src/config/env.schema.ts`, `.env.example`)
| Name | Rule | Fake example | Default |
|------|------|--------------|---------|
| `FEATURE_REMEDIATION_WRITE_ENABLED` | `z.enum(['true','false']).default('false')` (the code only honours the exact string `true`) | `false` | `false` |
No other variable. Reuses `GITHUB_APP_*`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_API_BASE`, `WEB_ORIGIN`. Do not add a write-specific secret.

## npm deps
None new (`zod`, `pg`, `@nestjs/*`, existing `@audit/shared`). Tests use jest like the live specs.

## Runner / queue / worker / token scopes
None. All calls are session-authenticated browser endpoints plus the existing webhook. No worker token, no queue, no internal endpoint.

## Routes (all under `/v1`, session + CSRF, behind `GithubConfiguredGuard`)
- `GET  github/write/status?installationId=<uuid>` -> `GithubWriteStatusDto`
- `POST github/write/optin` `{ installationId, acknowledged: true, ackVersion }` (owner)
- `POST github/write/optin/confirm` `{ installationId }` (owner)
- `POST github/write/optin/revoke` `{ installationId }` (owner; allowed with the flag off)
- `POST remediation/patches/:patchId/pull-request` `{ confirmCiPaths? }` (owner or the patch's approver)
- `GET  remediation/patches/:patchId/pull-request` -> `RemediationPrDto` (with history)
- `GET  remediation/projects/:projectId/pull-requests` -> `{ pullRequests }`
Route order: all are static two-or-more-segment paths; no overlap with the live `GithubController` (`github/installations`, `github/repos/...`, `projects/...`). If 4b has `remediation/patches/:id` (one param) there is no clash with `.../:patchId/pull-request`.
Refusals are `{ code, message }` with 403/404/409 (never 5xx); the web should map `code` (list in `WRITE_REFUSAL_CODES`) to plain sentences.

## Web (not staged: web paths are not mine). Contract for the web builder
- Integrations page, new "Pull requests from the platform" card per GitHub connection. States from `GithubWriteStatusDto.state`: `disabled_by_platform` ("Switched off on this platform. Your team cannot use this yet."), `not_opted_in`, `requested` (show `upgradeUrl` as a link to GitHub and a "I accepted it on GitHub, check now" button -> confirm), `active`, `permission_missing`, `revoked`. Show `WRITE_ACK_TEXT` in full next to the checkbox; send `ackVersion: WRITE_ACK_VERSION`. Page starts with a "What is this page?" box; text only; honest empty states.
- Patch review page: after approval, a "Open a pull request" button (only when `state = active`), CI/key-file confirmation checkbox when the refusal is `ci_paths_need_confirmation`, then the record with `statusLabel`, `prUrl` link, and history. Copy for `merged` must not say fixed or resolved.
- Menu: no new top-level item; reachable from Integrations and the patch page.

## Migration
`0025_github_write_prs.sql`: `github_write_optin_events` (append-only), `remediation_prs`, `remediation_pr_status_history` (append-only, transition trigger). RLS ENABLE+FORCE, USING+WITH CHECK, least-privilege grants, same-org triggers. Depends on 0002/0003 (`organizations`, `audit_log`), 0006 (`projects`), 0016 (`github_installations`, `github_repos`). `remediation_prs.patch_id` has NO foreign key (4b's 0024 table name is unknown to me): add `FOREIGN KEY (patch_id) REFERENCES <0024 patch table>(id)` in a later migration if 4b agrees. Add DB tests listed in `docs/github-write-scope.md`.

## CI
No new job. Make sure the migration-number check allows 0025 and jest picks up `apps/api/src/github-write/*.spec.ts`.

## IMPLEMENTED_MODULES / MODULE_CHECKS
None (this is delivery plumbing, not an audit module).

## main.ts
Nothing new (no raw-body route of its own; the live webhook route already has it).

## Gate and flag behaviour
- Flag off (default): `deliver`, `request` and `confirm` throw 403 `feature_disabled` before any query; `status` reports `disabled_by_platform` without calling GitHub; `revoke` still works; `pull_request` webhooks only touch records that already exist.
- Flag on: still needs (a) an owner opt-in event `activated`, (b) a live GitHub check showing contents+pull_requests write, (c) an approved patch with a recorded approval, (d) the project to be a GitHub project. Mode B and live-scan flags are unrelated and untouched.

## Legally sensitive
Write access to customer repositories; acknowledgement text needs legal review; approver name goes into the customer's repo history; responsibility for AI-generated patches is a terms question.

## Open questions
1. Separate "write" GitHub App vs. one App with raised permissions (see doc). Recommended: separate App, so read-only installs can never be asked for write. Needs owner decision.
2. Should a PR be a draft? Not used (draft availability differs by plan; unverified).
3. Crash-window recovery (branch or PR created but not recorded): accept the documented `failed` + manual cleanup, or add a reconcile job that looks up the ref/PR by branch name?
4. Who may trigger delivery: now owner or the approving user. Is that the right rule given roles are only `owner | member`?
5. Preserving file modes needs 4b to pass `mode` for existing files.
6. Verify on a test repo before enabling the flag: tree `sha: null` deletes, 422 on existing ref, installation settings URL, token narrowing via `repository_ids`.

> INTEGRATION FIX: the "Mandatory" wiring in Nest wiring step 2 is now done. `apps/api/src/github-write/remediation-patch-source.ts` implements `APPROVED_PATCH_SOURCE` (reads 0024 tables, applies the 4b diff over the snapshot files) and `REMEDIATION_STATE_SINK` (inserts `remediation_events` rows only; a merge is `pr_merged_awaiting_rescan`). `GithubWriteModule` registers both plus `SNAPSHOT_FILE_SOURCE`/`StorageModule`. Known limits: delete actions are not produced (4b diffs are upsert-only), approver name is the email local part, evidence hash is the finding fingerprint, ZIP-upload snapshots give an empty `baseCommitSha` so delivery is refused (GitHub-commit snapshots only). Requires `tar` in apps/api (already a 4b TODO).
