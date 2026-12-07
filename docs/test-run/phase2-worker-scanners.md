# Phase 2 test: audit-worker, scanners, accuracy-harness, github-clone

Commands (per package): `pnpm typecheck`, `pnpm test` (vitest run). Shared was already built by the base step.

## Results (final)
| package | typecheck | tests | Phase 1 baseline |
|---|---|---|---|
| workers/audit-worker | clean | 27 files, 427 passed, 4 skipped (4 skipped: win32-only POSIX permission/symlink tests) | 145 |
| workers/scanners | clean | 8 files, 133 passed | 38 |
| tools/accuracy-harness | clean | 4 files, 51 passed | 49 |
| workers/ingest-worker | n/a (not touched) | 10 passed | 10 |
| workers/ingest-sandbox | n/a (not touched) | 154 passed | 128 |

Shared helper test: github-tree.test.ts "same contentHash as the ZIP validator algorithm" passes; github-tree.ts imports comparePaths from ingest-sandbox checks and uses the identical text ('path\0sha256hex\n', code-point sort), confirmed by reading checks.ts contentHashInput.

## Fixes (all in code I own)
1. workers/audit-worker/src/runners/db/text.ts:48 `replaceAll('\', '/')` was an unterminated string (TS1002), breaking typecheck and any import of the file; now `'\'`.
2. workers/audit-worker/src/incremental/changed-files.ts:92 passed `readonly SnapshotFileEntry[]` to shared diffSnapshots (mutable param type); now passes copies.
3. workers/audit-worker/src/jobs/github-ingest.ts REPO_RE accepted `../x` (dots allowed, value is appended to the clone URL path). Real defect, test "rejects repo with traversal-like text" caught it; regex now rejects `..` anywhere, same as clone.sh.
4. Tests wrong on Windows (no source change): github-tree.test.ts backslash-name case only runs where path.sep is '/' (path.join turns it into a separator on Windows, real names cannot contain it); runners/quality/shared-run.test.ts TTL test used 5 ms TTL which expired during the run on slow Windows I/O, now 200 ms TTL / 400 ms wait. No assertion removed.

## Read-through: workers/github-clone
`bash -n clone.sh` OK (shellcheck not installed). Reviewed: inputs validated by case patterns (rejects `..`, extra slashes), token only via GIT_CONFIG_* env and unset, no set -x, stderr discarded, hooks never run, size/entry caps pre-checkout. No defect found. Still UNVERIFIED (needs a real run with network): fetch by full SHA, checkout-index on a bare repo, `git bundle create` on a shallow repo (script degrades to history=failed), Dockerfile base tag debian:bookworm-20241202-slim existence.

## Remaining / for the owner
- github-clone image and clone.sh were not built or run (not in scope, no GitHub access).
- Incremental scans are not wired (see phase2-wire-worker.md open items); history scanning stays 'no_history' until the API getRunSpec returns historyObjectKey.
- No contract changes.
