# Sprint 2 status

Date: 2026-11-30. Scope: docs/14-phase1-solo-build-plan.md, Sprint 2 (weeks 5-6).

**Honest summary: Sprint 2 code, SQL, Dockerfiles and tests are written. Nothing has been run.** No install, no build, no typecheck, no migration, no test, no container, no antivirus signature download. Every "built" below means "files exist", not "works". The owner asked for build only. Several files were written in parallel by different parts, so expect interface mismatches on the first run.

Sprint 2 row of docs/14: "Projects + ZIP ingestion: upload, size/file-count limits, zip-bomb, path-traversal and symlink rejection, safe extraction in a no-network container, antivirus scan, content hash, specific rejection reasons."
Done when: "Hostile-archive test corpus passes; Projects list + upload screens work."

Doc 12 acceptance item touched (docs/14 section 5): "Tenant-isolation matrix and ZIP hostile-archive suites are green in CI" (the ZIP half). Neither suite has ever run.

Paths are relative to c:\saas_TESTING.

## Done-when item A: hostile-archive test corpus passes

| # | Check | Built (files) | Verified by running? |
|---|---|---|---|
| A1 | Shared limits, rejection codes and manifest/request schemas exist in one place | packages/shared/src/ingest.ts, projects.ts, ingest.test.ts | No |
| A2 | Validator rejects every hostile class with the right code (not_a_zip, empty_archive, encrypted_entry, zip_too_large, too_many_files, uncompressed_too_large, file_too_large, compression_ratio, overlapping_entries, path_traversal, absolute_path, symlink_entry, special_file, path_too_long, path_too_deep, name_collision, unsupported_compression, invalid_filename) | workers/ingest-sandbox/src (validate.ts and helpers), package.json, tsup.config.ts | No |
| A3 | Validator never throws on hostile input and leaves outDir empty on rejection | same; asserted in tests/ingestion-corpus (corpus.test.ts) | No |
| A4 | Nothing is written outside outDir for any case | tests/ingestion-corpus/src/harness.ts (temp root listed before and after) | No |
| A5 | Every code in REJECTION_CODES has a corpus case (malware_detected and internal_error exempt) | tests/ingestion-corpus/coverage.test.ts, src/cases.ts, src/rawzip.ts, src/builders.ts | No |
| A6 | Accepted archives give a stable content hash and a correct manifest | tests/ingestion-corpus/corpus.test.ts (determinism, excludes) | No |
| A7 | Sandbox image builds and runs with no network, read-only root, no capabilities | workers/ingest-sandbox/Dockerfile, .dockerignore; scripts/run-ingest-sandbox.sh and .ps1 | No |
| A8 | Antivirus runs as a separate no-network container over the extracted tree; a hit rejects with malware_detected; a missing or malformed result is an error, never "clean" | workers/clamav (Dockerfile, scan.sh, README.md); workers/ingest-worker/src/av-runner.ts; scripts/clamav-update-db.sh and .ps1, run-clamav.sh and .ps1 | No |
| A9 | Worker orchestration: download, validate, scan, pack, upload, report; temp dir always removed | workers/ingest-worker/src (main.ts, worker.ts, config.ts, sandbox-runner.ts, av-runner.ts, pack.ts, api-client.ts, pack.test.ts, sandbox-runner.test.ts) | No |
| A10 | Content hash computed and stored; snapshot tar.gz uploaded under tenants/{orgId}/snapshots/ | validator manifest contentHash; workers/ingest-worker/src/pack.ts; apps/api/src/ingest/ingest.service.ts | No |
| A11 | API size cap enforced while streaming; first 4 bytes must be PK\x03\x04 | apps/api/src/projects/uploads.service.ts, apps/api/src/storage (storage.service.ts, storage.errors.ts, spec) | No |
| A12 | Signed job token; internal result endpoint idempotent, outside session and CSRF | apps/api/src/ingest (job-token.ts, ingest.controller.ts, ingest.service.ts, ingest.dto.ts, ingest.module.ts, specs); apps/api/src/queue; tests/tenant-isolation/internal-ingest.test.ts | No |
| A13 | Corpus runs in CI | .github/workflows/ci.yml (an ingest-image-build step builds both images without running them). ci.yml now has an `ingestion-corpus` job that runs `pnpm --dir tests/ingestion-corpus test` (it needs a committed pnpm-lock.yaml for `--frozen-lockfile`) | No. Not yet run in CI |

## Done-when item B: Projects list + upload screens work

| # | Check | Built (files) | Verified by running? |
|---|---|---|---|
| B1 | Migration 0006: projects columns, uploads and snapshots tables, RLS enabled and forced | apps/api/db/migrations/0006_projects_uploads.sql | No |
| B2 | Create project, list, get (tenant-scoped, audit rows project.created) | apps/api/src/projects (controller, service, dto, mappers, module, spec, README.md) | No |
| B3 | Upload endpoint streams the ZIP, inserts uploads row, enqueues job (audit row upload.created); list uploads; get upload | apps/api/src/projects/uploads.service.ts, projects.controller.ts; apps/api/src/queue (queue.service.ts, module, spec) | No |
| B4 | Result recorded as accepted or rejected (audit rows upload.accepted, upload.rejected); snapshot row and last_snapshot_id | apps/api/src/ingest/ingest.service.ts | No |
| B5 | Tenant isolation for uploads, snapshots and the internal endpoint | tests/tenant-isolation (internal-ingest.test.ts; check whether matrix.test.ts and catalog.test.ts now cover uploads and snapshots) | No |
| B6 | Projects list page, new-project page, project detail with upload | apps/web/src/app/projects/page.tsx, projects/new/page.tsx, projects/[id]/page.tsx; apps/web/src/lib/projects-api.ts | No |
| B7 | Upload panel: pre-check, progress stages, polling status, specific rejection card with plain-language fix | apps/web/src/components/upload (UploadPanel.tsx, UploadStages.tsx, RejectionCard.tsx, precheck.ts, precheck.test.ts); apps/web/src/lib/uploads-api.ts | No |
| B8 | Screens show backend data only (no mock data) | scripts/check-no-mock-data.mjs | No |
| B9 | Decision records and this file | docs/decisions/D-2026-08-ingestion-pipeline.md, D-2026-09-ingest-limits.md, D-2026-10-snapshots-storage.md, docs/sprint-2-status.md, docs/known-unknowns.md | Not applicable (documents); not yet reviewed by the owner |

## Suggested first-run order (when testing is allowed)

Run in order; stop at the first failure.

1. `pnpm install` (creates pnpm-lock.yaml; commit it). Also `pnpm install --dir tests/ingestion-corpus --ignore-workspace`.
2. `pnpm --filter @audit/shared build`
3. `copy .env.example .env` (PowerShell). Set INGEST_JOB_SECRET (a long random dev value), API_INTERNAL_URL, INGEST_TMP_DIR (a folder Docker can bind-mount), CLAMAV_DB_DIR, DOCKER_BIN if needed. Keep dev values out of production.
4. `pnpm --filter @audit/ingest-sandbox build`, then `docker build -f workers/ingest-sandbox/Dockerfile -t audit-ingest-sandbox:local .` (context is the repo root)
5. `docker build -t audit-clamav:local workers/clamav`, then `scripts\clamav-update-db.ps1` (the only step that uses the network; downloads signatures into CLAMAV_DB_DIR)
6. `pnpm --dir tests/ingestion-corpus test` (the corpus; needs only step 2, because the validator is imported by relative path)
7. `docker compose -f infra/docker-compose.yml --env-file .env up -d` (Postgres, Redis, MinIO; check that the `uploads` and `workspaces` buckets exist). Existing Postgres volumes keep the old roles; recreate if Sprint 1 role setup changed.
8. `pnpm --filter @audit/api migrate` (applies 0006); run it twice to check it is idempotent
9. `pnpm typecheck`, then `pnpm test` (API, worker and shared unit specs) and the tenant-isolation tests
10. Start `pnpm --filter @audit/api dev`, `pnpm --filter @audit/ingest-worker start`, `pnpm --filter @audit/web dev`
11. In the browser: sign up, create a project, upload a small valid ZIP (expect accepted and a snapshot object in MinIO), then upload a zip with a `..` entry (expect a path_traversal rejection card). Optional: upload the EICAR test string in a file (expect malware_detected).

## Known gaps and risks

- No test run yet. Expect typos, wrong imports and SQL errors on first run; the tables are a checklist, not a result.
- No per-job scoped S3 credentials: the worker holds one key pair that can read 'uploads' and write 'workspaces' for every tenant. A compromised worker reaches all tenants' objects.
- The worker needs docker, and docker socket access is root-equivalent. Run it on a dedicated host; see D-2026-08.
- The tar snapshot is not consumed by scanners until Sprint 4. Sprint 3 and 4 must define how a scanner gets it.
- No resumable or chunked uploads: a dropped connection restarts the upload. The API and any proxy must allow request bodies up to INGEST_LIMITS.maxZipBytes.
- No check that antivirus signatures are fresh: an old signature DB scans silently. Add a freshness timestamp and refuse or warn past a threshold.
- The internal endpoint (POST /v1/internal/ingest/result) relies on network restriction plus the signed token. It must not be reachable from the internet; no mTLS yet.
- Nested archives (a zip inside the zip) are stored as files and not extracted, so they are not scanned by antivirus or analysed later.
- Limits are provisional (D-2026-09) and not calibrated.
- The raw upload is kept in 'uploads' indefinitely until Sprint 11 retention work.
- Cleanup of sandbox-owned files in INGEST_TMP_DIR can fail with rootful docker (see workers/ingest-worker/README.md); a purge job for old temp dirs is not built.
- No rate limit or per-org upload quota on the upload endpoint yet (Doc 07 rate limits are calibrated in Phase 3).
- Only ZIP projects exist; source_type 'github' is a column value with no code behind it.
- The CI corpus job (A13) exists but has never run; it fails until pnpm-lock.yaml is committed.
- Reconciliation edits (read-only review, nothing run): the worker now passes no command to the sandbox and ClamAV images (their ENTRYPOINTs supply it); ClamAV DB mounts at /db and the worker reads `result` from av.json; the sandbox bundle is copied as /app/cli.mjs (ESM); 0006 gained a trigger that stops projects.last_snapshot_id pointing at another org's snapshot; the HTTP error filter now honours a `code` on exceptions.
- Decisions D-2026-08, 09 and 10 are proposals; the owner has not confirmed them. D-2026-05, 06 and 07 from Sprint 1 are still unconfirmed too.
- Open Sprint 1 items still stand (docs/sprint-1-status.md), including GET /v1/org not using org_member_directory.
