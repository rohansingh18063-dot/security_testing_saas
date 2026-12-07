# workers/audit-worker test run

Commands (cwd workers/audit-worker):
- `pnpm exec tsc --noEmit`: initially 5 errors (test files only); now 0 errors.
- `pnpm exec vitest run`: initially 141 passed, 1 failed, 3 skipped; now 10 files passed, 145 passed, 3 skipped (win32 symlink/chmod tests skipped by design), 0 failed.

Fixes
- src/sandbox/container.ts: added exported `normalizeHostPath` (win32 drive paths -> `C:/dir/sub`), applied to all bind-mount sources in `buildScannerArgs`; comma/newline injection checks unchanged.
- src/sandbox/container.test.ts: added normalizeHostPath tests (win32, POSIX, linux, argv, comma rejection).
- src/jobs/audit-run.test.ts: test used module '01' for the not-implemented fallback, but 01 now has a real runner; switched to '02'. ApiClient mocks gained postDependencies/postArtifact.
- src/runners/{dependencies,infra,secrets}.test.ts: loadConfig mocks gained SCANNER_IMAGE_SEMGREP and RULES_DIR (type errors).

Reviewed, no change needed: tar filter (rejects backslash, drive letters, `..`, links; tests pass on Windows), S3Client uses forcePathStyle: true, BullMQ workers use maxRetriesPerRequest: null connection. main.ts not executed (needs Redis/MinIO/API).

Not verified: real Docker runs, live MinIO/Redis, real tar download. No contract changes.
