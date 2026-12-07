# D-2026-15: Secrets in git history cannot be assessed for ZIP uploads

Status: Proposed - owner to confirm

```
Decision ID: D-2026-15
Date: 2026-11-30
Decision:
  1. The Sprint 2 ZIP validator EXCLUDES the .git/ directory from every accepted snapshot
     (D-2026-08). The Secrets module therefore scans only the files in the working tree. It cannot
     see a secret that was committed and later deleted.
  2. The check 'Secrets in git history' (checkId secrets_in_git_history) is always recorded for ZIP
     projects with outcome 'not_assessed' and reason code 'no_git_history_in_upload'. The text shown
     is: "ZIP uploads do not include git history; connect a GitHub repository (Phase 2) to check it".
     It is never recorded or shown as passed, and never omitted.
  3. "No issues found" for secrets always means "in assessed scope" (files in the upload). The
     Secrets page says so next to the result.
  4. The run summary stores gitHistoryAssessed: false so a later source type can set it true.
  5. The Phase 2 option is chosen by the owner later; this record only fixes Phase 1 behaviour.
Options considered:
  - A. Record not_assessed and say so (chosen for Phase 1): honest, no new attack surface.
  - B. Phase 2: connect a GitHub repository and clone with full history inside a sandbox container
    (network allowed only to the git host during the clone step, then a second network-none step
    runs gitleaks over the clone). Risks: needs repository access tokens (storage, scope, revocation);
    a clone is hostile input (git hooks are not run by clone, but submodules, LFS, huge history,
    crafted packfiles and symlinks need limits); history scans are slow and large; findings in old
    commits need their own wording because the secret may already be rotated or deleted.
  - C. Phase 2: optionally accept .git/ in ZIPs with strict limits (object count, total size,
    pack size, no alternates, no hooks, no config, no worktrees, no submodule fetch). Risks: .git is
    a rich attack surface (config can name external commands such as fsmonitor or hooks; alternates
    can point outside the workspace; packfiles can be decompression bombs); it also contradicts the
    simple rule the validator has today, and uploaded history may contain more secrets than a
    working tree, increasing the sensitivity of what we hold. If chosen, scan with
    `gitleaks git` against a copy using a sanitised config, never by running git in the repo with
    its own config.
  - D. Show the check as passed with a caveat: rejected, it is dishonest.
  - E. Hide the check: rejected, users would assume it was covered.
Evidence (links to docs/spikes/reports):
  - docs/03 Module 06, docs/05 threat model, docs/14 Sprint 4
  - workers/ingest-worker and apps/api ingest validator (Sprint 2), D-2026-08, D-2026-09
  - apps/api security module, apps/web security components
  - Nothing run yet (docs/sprint-4-status.md). Behaviour of `gitleaks git` is not verified.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - docs/03 Module 06 should state that the git history check needs a GitHub source (Phase 2).
  - The "no_git_history_in_upload" reason code lives in packages/shared/src/outcome.ts and the UI copy.
  - A user who needs history coverage today must run gitleaks themselves; the page should not
    imply the product covers it.
  - If option B or C is chosen, a new decision record is needed, with a sandbox and limits review.
Review date: 2027-01-15
```
