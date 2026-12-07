# Incremental scans (module 01 only)

## What it is
When a project is uploaded again, module 01 (code security, Semgrep) may scan only the files that changed and
carry over the earlier results of unchanged files. Every other module always runs fully. The support table is
`INCREMENTAL_MODULES` in `packages/shared/src/incremental.ts`; anything not listed as `true` runs fully.

Why only 01: the community Semgrep engine analyses one file at a time, so a file's result depends only on its own
content, the rules and the engine version. Dependency, secret-history, infrastructure and graph modules look across
files or at the whole tree, so a changed file can change results elsewhere.

## Flow
1. `decideScanMode` (shared): full unless the module is supported, a previous assessed run exists, both manifests
   exist, rules/scanner are unchanged and the user did not ask for a full scan.
2. `parseManifest` + `planChangedFiles` (`changed-files.ts`): added + changed files become the target list. Falls
   back to full when the list is over 2000 files, over 50 percent of the snapshot, or the snapshot is empty.
3. `prepareTargets` (`targeted-scan.ts`): writes `targets/files.txt`, mounted read-only at `/targets`.
4. `workers/scanners/semgrep/targets.sh` scans only those files.
5. `mergeIncrementalFindings` (shared): previous findings of unchanged files + fresh findings. Previous findings of
   changed or removed files are dropped; the targeted scan re-reports what still applies.

Safe defaults: a missing or damaged manifest, a rules change, an unreadable target list, or any doubt means a full scan.
The audit summary should record `scanMode: 'incremental' | 'full'` and the reason code so the page can say
"Re-checked 12 changed files; results for 240 unchanged files were carried over from the previous check."
Never present a carried-over result as freshly checked.

## Automated check (written, not yet run)
`workers/audit-worker/src/incremental/equivalence.test.ts` uses a fake per-file scanner and shows that targeted + carried
over equals full for added, changed, removed, renamed and unchanged files, and shows why a cross-file rule breaks it.
It does not prove anything about real Semgrep.

## Real-run procedure (when running programs is allowed)
Prerequisites: semgrep image built with `targets.sh` as entrypoint; Docker running; the repo's `rules/semgrep`.

1. Take a fixture, for example `fixtures/vuln-express-shop`. Copy it twice to temp dirs `base/` and `head/`.
2. In `head/` make a controlled change set: edit two source files (one that adds a vulnerable pattern, one that
   removes one), add one new file with a known finding, delete one file with a finding, rename one file, leave the
   rest untouched. Include at least one file that `.semgrepignore` or default excludes would skip (for example under
   `test/` or a `*.min.js`).
3. Build manifests for both (`path`, `sha256`, `size`; same algorithm as ingest).
4. Run the scanner container (flags as in `scripts/run-scanner.sh`) four ways, saving each `semgrep.json`:
   - A: full on `base/`
   - B: full on `head/`
   - C: targeted on `head/` with the target list from `planChangedFiles(base, head)`
   - Check `/out/targets-summary.txt` reports `requested == scanned`.
5. Normalise A, B, C with the Semgrep adapter and fingerprint them. Compute
   `merge(A without changed or removed files, C)` and compare with B on (file, line, ruleId, fingerprint).
   They must be identical. Record the result in the sprint status document.
6. Repeat with the ignore-case file from step 2. If a file excluded by a full scan is reported by the targeted scan
   (or the reverse), targeted mode must either filter such paths in `targets.sh` the same way or incremental stays off.
7. Confirm `/bin/sh` exists in the image (the script exits with an error immediately if not; then switch to a
   small static wrapper or pass paths through the worker-built argument list).

Pass criteria: sets equal in steps 5 and 6; if not, keep `INCREMENTAL_MODULES['01']` set to `false` until fixed.
