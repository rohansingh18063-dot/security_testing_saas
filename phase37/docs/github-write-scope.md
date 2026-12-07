# GitHub write scope: branch and pull request delivery (Phase 4, builder 4c)

Status: built, NOT run, NOT tested against GitHub. Disabled by default.
Flag: `FEATURE_REMEDIATION_WRITE_ENABLED=false`. Only the exact string `true` turns it on; anything else (unset, `1`, `TRUE`) means off.

## What it does

When a person on the customer's team has approved a patch, the platform can deliver it to GitHub as:

1. a NEW branch `audit/fix-<12 hex>` (the hex is the first 12 characters of the patch id), started from the **audited commit**, not from the current head;
2. one commit that contains only the approved patch;
3. a pull request from that branch into the repository's default branch.

It never merges, never pushes to an existing branch, never force-pushes, never touches the default branch. A person on the customer's team merges or closes the PR.

Out of scope here: producing the patch and recording its approval (builder 4b, migration 0024), the sandbox run and verification (4a), and the web screens (the contract for them is in `integration/4c-github-write.md`).

## The flow

```
owner: Integrations page -> "Let this app open pull requests" -> reads acknowledgement text -> POST github/write/optin   (recorded: who, when, text version)
owner: accepts the extra permission request on GitHub -> POST github/write/optin/confirm   (succeeds only if GitHub reports write NOW)
member/owner: approved patch -> POST remediation/patches/:patchId/pull-request
platform: checks -> one-repo write token -> blobs -> tree -> commit -> create branch -> open PR -> records everything
GitHub: PR merged / closed / reopened -> webhook -> history row + 4b is told (a merge never resolves a finding)
```

## Invariants, where they are enforced, how they are tested

| # | Invariant | Code guard | Written test |
|---|-----------|-----------|--------------|
| 1 | No write while the flag is off | `assertFeatureEnabled` (first line of `deliver`, `request`, `confirm`); opt-in `revoke` is always allowed | `write-guards.spec.ts`, `github-write-delivery.service.spec.ts` (no query, no GitHub call), `github-write-optin.service.spec.ts` |
| 2 | No write without an approved patch | `assertApprovedPatch`: status must be exactly `approved` AND a recorded approval (user id + time) must exist | same specs: draft/rejected/superseded/no approval refused, nothing recorded |
| 3 | Default-branch push impossible even if requested | `assertFixBranch` (shape `audit/fix-<12 hex>`, protected-name deny list, never equals base or default), `assertCreatableRef`; the client has NO update-ref, delete-ref, merge or contents-API method; DB CHECK on `head_branch` | `write-guards.spec.ts`, `github-write.client.spec.ts` (method list pinned, source scan), delivery spec (default branch named like the fix branch is refused) |
| 4 | Never force-push | Branch is created with POST `/git/refs` (GitHub rejects an existing ref); no PATCH exists in the client | client spec |
| 5 | Token scoped to one repository | `buildWriteTokenRequest` + `assertWriteTokenRequest`: one `repository_ids` entry, exactly `contents:write`, `pull_requests:write`, `metadata:read` | `write-guards.spec.ts`, client spec (body asserted) |
| 6 | Tokens never logged or stored | token is a local variable; `GithubApiError` carries status and a fixed label only; history/audit hold fixed reason codes; client has no logger | client spec (echoed token not in error, source has no logging), delivery spec (token not in audit/history/SQL) |
| 7 | Opt-in per org, with who/when | `github_write_optin_events` (append-only); delivery needs newest event = `activated` AND a live GitHub check showing write | optin spec |
| 8 | PR body states findings, evidence and disclosure | `buildPrBody`: "AI-generated patch, human approved by <name>" (template patches say "Template-generated patch (deterministic, no AI)"); ids, paths, lines and hashes only, never a snippet | `pr-body.spec.ts` |
| 9 | Status history append-only, legal transitions only | trigger `remediation_pr_history_check`, no UPDATE/DELETE grants, update-reject trigger | needs a DB test (see below) |

DB-level checks (migration `0025_github_write_prs.sql`) have no spec file here because I may only write under my owned paths. Suggested tests for the integrator's DB suite: an `audit_app` UPDATE or DELETE on both append-only tables fails; an illegal transition (`merged -> pr_open`) fails; `head_branch = 'main'` fails the CHECK; a row of org A is invisible and not insertable under org B's `app.current_org_id`.

## What a merge means

A merged PR sets the PR record to `merged` and tells 4b through `RemediationStateSink.onPrOutcome`. It does NOT mark any finding resolved. The deterministic engine decides that only after a re-scan no longer reports the finding. The UI label for `merged` reads "Merged by your team. Not verified until the next re-scan." The PR body says the same. AI output never changes a finding's severity, status or a check outcome: this module does not read or write findings at all.

## Real-world limits and honest caveats

- **GitHub App permissions are set per App, not per install.** "Default install stays read-only" is guaranteed at the TOKEN level: all existing platform code mints tokens with explicit read-only permission maps, and this module mints a write token only after the opt-in and a live permission check. If the operator declares `contents:write` and `pull_requests:write` on the App, GitHub may ask new installers for them at install time. Existing installations get a permission-change request that the customer accepts or ignores. A cleaner alternative is a second, separate "write" GitHub App; it is not built (open question in the integration note).
- Unverified GitHub details (comments in code: `TODO(pin on first install)`): the installation settings URL used for the "review permission request" link; `sha: null` in a tree entry deleting a file; HTTP 422 for an existing ref; whether commits made with an installation token are shown as verified (nothing here claims it).
- Branch protection, required reviews and required status checks on the customer's repository still apply to the PR and are not bypassed.
- Crash windows: if the process dies after the branch is created but before it is recorded, or after the PR opens but before it is recorded, a retry gets 422 from GitHub and the delivery is marked `failed` with a fixed reason. The platform never deletes or moves a branch; the owner removes the stray branch or the platform record is linked by hand.
- Binary patches, symlinks and submodule changes are refused. Existing file modes are preserved only if 4b supplies `mode`; otherwise 100644 is used.
- Patches that touch `.github/`, other CI config, `.env*` or key files need an extra confirmation (`confirmCiPaths`). `.git/` and `.gitmodules` are always refused.
- The `webhook` PR handling is blind to a PR event that arrives before the platform has recorded the PR number (the delivery id is already marked seen by the live webhook service).

## Legally sensitive

- The platform writes to a customer's repository. The acknowledgement text in `packages/shared/src/github-write.ts` (`WRITE_ACK_TEXT`, version `WRITE_ACK_VERSION`) needs legal review before launch, and any change must bump the version.
- Commits are authored by the GitHub App identity, with the approving person named in the commit message and PR body. Who is responsible for the content of an AI-generated patch is a terms-of-service question for counsel.
- The approver's display name is written into the customer's repository history.
