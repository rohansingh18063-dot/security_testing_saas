# Gitleaks over git history (module 06, check `secrets_in_git_history`)

Phase 2 only, for projects imported from GitHub. ZIP uploads have no history and keep the check as `not_assessed` with reason code `no_git_history_in_upload` (D-2026-15).

## How it runs

1. The `github-ingest` job stores `tenants/<org>/snapshots/<id>.history.bundle` next to the snapshot (a `git bundle` of the pinned commit's history, at most 20000 commits; `truncated` is recorded when the history is longer).
2. When the audit's secrets runner starts, `runSecretsHistory` (`workers/audit-worker/src/runners/secrets-history.ts`) downloads the bundle into the job directory and starts the image `audit-scanner-gitleaks-git:local` (`Dockerfile.git`, entrypoint `scan-git.sh`) with:
   - **network none**, read-only root filesystem, all capabilities dropped, no-new-privileges, uid 65532, pids/memory/cpu limits;
   - the bundle directory mounted read-only at `/scan`, an output directory at `/out`.
3. `scan-git.sh` creates a fresh bare repository, `git fetch`es the bundle into it (so no config, hook or attribute file from the remote repository is ever used), and runs `gitleaks git` over it with `--redact=100`.
4. The worker reads `gitleaks-git.json` and `git-status.json`. Findings are posted through the normal findings endpoint with the same masking rules as the file scan.

## No secret value is kept (same four layers as the file scan)

- `--redact=100`: the report never contains a value.
- The worker declares only `RuleID`, `File`, `StartLine`, `EndLine` and `Commit` when reading a record. `Secret`, `Match`, `Line`, `Author`, `Email`, `Message` and `Date` are never read, so author names and e-mail addresses (personal data) are never copied either.
- `FindingsIngestRequestSchema` and the `audit_findings_secret_masked` CHECK reject anything but the fixed mask.
- The UI shows only the fixed mask.

## Wording of history findings

- Rule id: `hist-<gitleaks rule id>` (shortened to 40 characters). The prefix is how the API separates history findings from file findings so the two checks count correctly.
- Title: the usual title plus ` (git history)`.
- Description (fixed text): `Possible hard-coded secret found in git history (commit <7 hex>). The value is never stored. It may already be removed from the current files or rotated; if it was ever real, treat it as exposed and rotate it.` Only the SHORT commit id (7 hex characters) is used: a commit id is not a secret, but a full 40-hex id looks like a credential to the shared masking filter and would be rejected.

## Check outcome

The runner reports `gitHistoryStatus` in the module summary:

| `gitHistoryStatus` | check `secrets_in_git_history` |
|---|---|
| `assessed`, no history findings | `passed` (read as "no issues found in the assessed history"; the reason says so when truncated) |
| `assessed`, history findings | `failed` |
| `failed` (container or API trouble) | `error` (reason code `scanner_error`) |
| `no_history` (no bundle for this snapshot) | `not_assessed` (`no_git_history_in_upload`) |

## Unverified, confirm on the first real run

- `gitleaks git` exists from v8.19; flag names `--log-opts`, `--report-path`, `--redact=100`, `--exit-code` and acceptance of a bare repository path are from memory of gitleaks v8. Run `gitleaks git --help` in the built image.
- `git bundle create` from a repository fetched with `--depth` (done by `workers/github-clone/clone.sh`) may be refused by git, or may produce a bundle with prerequisites. `scan-git.sh` runs `git bundle verify`; a bundle that needs missing objects ends as `bundle_invalid`, which the check reports as `error`, not as passed. If this happens, switch the clone step to a full fetch limited by an object-store size cap.
- Whether `--log-opts="--all"` is the default; it is passed explicitly so only refs in the recreated repository (just the pinned branch) are read.
- Calibration: history scans produce more false positives than file scans (old test keys, rotated tokens). Run `scripts/accuracy-secrets` style fixtures with a bundle before trusting the numbers.
