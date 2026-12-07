# 4d-web-fix-center integration note (Phase 4, Web: AI Fix Center)

Status: REWRITTEN against the staged API after the Phase 4 review blocked the first version. Written, not run, not type-checked. The previous BLOCKER (web contract did not match 4a/4b/4c) is resolved by this rewrite: no endpoint, DTO field or state name is invented any more. Re-run review before merge.

Owned paths (only these changed): `phase37/apps/web/src/app/remediation/**`, `components/remediation/**`, `lib/remediation/**`.

## 1. Files to move
Copy `phase37/apps/web/src/**` into `apps/web/src/**` unchanged. No new files outside the three owned paths.

## 2. Shared barrel
`lib/remediation/types.ts` is now type-only re-exports from `@audit/shared` (remediation.ts, sandbox.ts, github-write.ts); nothing is declared locally. The barrel edits in INTEGRATION-PLAN 1.4.1 must be applied first. `SettingsForm.tsx` imports two runtime constants (`WRITE_ACK_TEXT`, `WRITE_ACK_VERSION`) from `@audit/shared`. The evidence-kind constant is NOT imported (guards.ts holds its own `REQUIRED_EVIDENCE_KINDS` strings), so the `EVIDENCE_KINDS` -> `VERIFICATION_EVIDENCE_KINDS` rename (plan 1.3 item 1) does not touch the web.

## 3. Edits to existing live files (not done by this builder)
- `apps/web/src/components/ModuleTheme.ts`: entry `fixes` href `"/fixes"` -> `"/remediation"` (keep key and colour).
- `apps/web/src/components/Sidebar.tsx`: AI Fix Center link -> `/remediation`.
- `apps/web/src/app/fixes/page.tsx`: replace with `redirect("/remediation")`.
- `apps/web/src/middleware.ts`: add `/remediation` to protected prefixes if it lists them.
- Finding detail page: add a link "Suggest a fix" to `/remediation?findingId=<uuid>` (the board then shows the propose panel and filters by that finding).

## 4. Routes
- `/remediation` board: Proposed, Approved, Applied or pull request opened, Verification finished, plus a Closed list. `?findingId=` shows the ProposePanel (templates, AI) and filters the list. Project filter. Gate banners.
- `/remediation/[patchId]` detail: labels, rationale (text), actions, pull request panel (pull_request delivery after proposal), automatic checks, new dependencies, per-file diff viewer (text only), verification panel with evidence, history (events).
- `/remediation/settings`: read-only server switches, Mode B (sandbox) gate and owner actions, GitHub write opt-in per installation (owner actions).

## 5. FINAL ENDPOINT LIST (all verified against the staged controllers)
Base `/v1`. Writes: session + CSRF (`ensureCsrf()` first).

4b `remediation.controller.ts`:
```
GET  /remediation/status                               -> RemediationStatusDto
GET  /remediation/findings/:findingId/templates        -> FixTemplateSummary[]
GET  /remediation/patches?projectId=&findingId=        -> { patches: PatchDto[] }
GET  /remediation/patches/:id                          -> PatchDto
GET  /remediation/patches/:id/events                   -> { events: PatchEventDto[] }
POST /remediation/patches/template {findingId,templateId,params,delivery} -> PatchDto
POST /remediation/patches/ai       {findingId,delivery}                    -> PatchDto  (403 ai_disabled when flag off)
POST /remediation/patches/:id/approve {reason,diffSha256,dependencyAck,extraPathAck} -> PatchDto
POST /remediation/patches/:id/reject  {reason}         -> PatchDto
POST /remediation/patches/:id/apply                    -> PatchDto  ("I applied it"; file delivery only)
POST /remediation/patches/:id/verify                   -> 202 {queued, testsWillRun}
POST /remediation/patches/:id/rollback {reason}        -> PatchDto
GET  /remediation/bundle?ids=<uuid,uuid>               -> application/zip (approved/applied/verified, file delivery)
```
4c `github-write.controller.ts`:
```
GET  /remediation/patches/:patchId/pull-request        -> RemediationPrDto (404 = none yet; UI treats as "no pull request")
POST /remediation/patches/:patchId/pull-request {confirmCiPaths?} -> RemediationPrDto
GET  /github/write/status?installationId=              -> GithubWriteStatusDto
POST /github/write/optin {installationId,acknowledged:true,ackVersion}   (owner)
POST /github/write/optin/confirm {installationId}                        (owner)
POST /github/write/optin/revoke  {installationId}                        (owner)
```
4a `sandbox.controller.ts`:
```
GET  /sandbox/gate                                     -> SandboxGateStatusDto
POST /sandbox/opt-in | /sandbox/opt-out | /sandbox/g4-acknowledge  (owner) body {acknowledgeRisk:true, noticeVersion}
```
Live (existing): `GET /me` (role, user id), `GET /github/installations` (for the per-installation write status), `GET /projects`.
Not used by the web: `GET /remediation/efficacy` (no UI yet), `GET /sandbox/runs*` (runs are shown only through verification evidence), `/internal/*`.

## 6. Vocabulary now used (API's own)
- Patch state: `proposed | approved | applied | verified | failed | rolled_back` (reject = `failed`, plus an approvals row with decision `rejected`).
- Verification outcome: `verified | fix_applied | finding_remains | regressed | new_findings | error`; tests `passed | failed | not_run | unavailable`.
- PR status: `creating_branch | branch_created | pr_open | merged | closed_unmerged | failed`; write opt-in state: `disabled_by_platform | not_opted_in | requested | active | permission_missing | revoked`.
- "Verified" is shown only when ALL hold: state `verified`, outcome `verified`, evidence of kinds `rescan`, `finding_absent`, `no_new_findings`, `tests` (rescan and tests with a run ref), `rescanRunId` set, `findingPresent === false`, `newFindingsCount === 0`, `testsStatus === 'passed'`. Otherwise it is downgraded with a stated reason. `fix_applied` is never shown as verified.

## 7. Gate behaviour in the UI
- Banners: `GET /remediation/status` (AI patches off, pull requests off) and `GET /sandbox/gate` (first closed layer: flag, G4 recorded, org opt-in, org acknowledgement; the server `reason` and `notice` are shown). Status not loaded = "could not be loaded" banner, nothing assumed on.
- Approve: needs state `proposed`, `validationStatus === 'passed'`, a diff, role owner/admin, a typed reason (10 to 2000 after trimming), a "reviewed" tick, a dependency tick when `newDependencies` is non-empty, a sensitive-files tick when `validation.requiresExtraPathAck`. Body carries `diffSha256` of the diff on screen (the server refuses if it changed). Disabled buttons always list their reasons.
- File delivery: bundle download (approved states), then "I applied this patch" (`/apply`, states the claim is not checked).
- Pull request delivery: "Open pull request" needs state `approved`, `delivery === 'pull_request'`, `remediationWriteEnabled`, owner or the approver, and the CI tick when `requiresExtraPathAck` (sent as `confirmCiPaths: true`). Server refusal codes (`not_opted_in`, `github_permission_missing`, `patch_stale_base`, ...) are mapped to plain sentences in `guards.errorText`. The server marks the patch `applied` when the PR exists.
- Verify: offered for state `applied`, owner/admin, and ONLY when `GET /sandbox/gate` says `allowed` (conservative, as the review asked). After the 202 the page polls the patch until a new verification id appears (max 10 minutes). Re-scan-only would be accepted by the API; relaxing the UI is a one-line change in `verifyBlockers`.
- Roll back: states approved, applied, verified, failed-with-appliedAt (PATCH_TRANSITIONS), typed reason. Copy says it records the decision and does not change code or delete branches.
- Text only everywhere: no HTML, no markdown, links only for `https://github.com/<owner>/<repo>/pull/<n>` and the GitHub permission-request URL; diff lines go through `safeLine` (secret shapes hidden, bidi/zero-width replaced, caps).

## 8. API GAPS (things the UI cannot do or shows weakly; none block the merge)
1. Actors are user ids only: `PatchEventDto.actorUserId` and `ApprovalDto.approvedBy` carry no display name, so history says "User ab12cd34". A name join in 4b would improve this.
2. No "verification running" state or endpoint: `/verify` answers 202 and the patch stays `applied` until the worker posts the result. The UI infers progress locally (polling).
3. `PatchDto` has no title, project name, repo, branch or model fields. Cards are titled by first file path; the finding link is by `findingId`. A finding title in the DTO (the bundle query already joins it) would help.
4. `requiresExtraPathAck` is used for both the approval tick and the PR `confirmCiPaths` tick. If 4c's "sensitive" set differs from 4b's, the PR tick can be wrong; the server remains the authority (`ci_paths_need_confirmation`).
5. The PR rollback comment in 4b says 4c closes the PR on a `rolled_back` event. 4c's delivery service shows no such code; the UI therefore tells the user to check GitHub.
6. Live `RoleSchema` is `owner | member`; approvals need `owner | admin`. Until the RBAC phase adds `admin`, only owners see enabled approve/verify buttons (the web check already accepts `admin`).
7. Template parameters: `FixTemplateSummary` carries no parameter schema, so the UI sends `params: {}`. Templates that need a parameter will be refused with `template_*` errors.
8. `GET /sandbox/gate` and `/remediation/status` are readable by any member (good); the opt-in routes are owner only, so non-owners see read-only settings.
9. Step-up re-authentication on approve (Doc 09) is not built: needs a 7a error code; the dialog shows the server message only.

## 9. Tests (written, not run)
`lib/remediation/guards.test.ts` (verified rules, approval, gates, blockers per state, rollback, pipeline, error mapping), `diff.test.ts` (unchanged), `diff-split.test.ts` (multi-file split and parse), `components/remediation/remediation-components.test.tsx` (badge, panel, approval form, diff escaping, banners, board, history, PR link rule). All use relative imports because `apps/web/vitest.config.ts` has no `@` alias. `react-dom/server` rendering, no new dependency.

## 10. Env, deps, CI
No env vars (existing `NEXT_PUBLIC_API_URL`), no npm deps, no migrations, no CI jobs. Confirm the web vitest include glob picks up `src/**`.

## 11. Legally / security sensitive
Approval is a recorded human act; copy says it does not change code and that the fix is not yet verified. Counsel should review wording around "Verified". No secrets rendered; no AI-supplied links.
