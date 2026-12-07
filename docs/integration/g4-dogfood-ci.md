# g4-dogfood-ci (workstream G, dogfood audit)

Files: `scripts/dogfood-audit.mjs`, `scripts/dogfood-audit.ps1`, `.github/workflows/dogfood.yml` (new file, nightly + manual). Written, not run.

## Integrators must do
- No shared exports, Nest modules, runners, migrations or package.json changes. The script has no dependencies (Node 20 global fetch/FormData).
- Make these consistent (the workflow sets all of them as fake CI values in its `env:` block):
  - API env (existing): `DATABASE_URL`, `REDIS_URL`, `S3_*`, `SESSION_SECRET`, `INGEST_JOB_SECRET`, `WORKER_TOKEN_SECRET`, `WEB_ORIGIN`, `COOKIE_SECURE=false`.
  - API env added by other parts, which the workflow already sets: `REPORT_URL_SECRET` (workstream F, min 32 chars) and `MFA_ENCRYPTION_KEY` (workstream G, base64 of 32 bytes; generated per run with `openssl rand -base64 32`). If the integrator renames either, edit the workflow `env:` block.
  - Worker env: `SANDBOX_IMAGE`, `CLAMAV_IMAGE`, `INGEST_TMP_DIR`, `CLAMAV_DB_DIR` (ingest-worker, required, absolute paths); `AUDIT_TMP_DIR`, `TRIVY_CACHE_DIR`, `SCANNER_IMAGE_*`, `RULES_DIR` (audit-worker).
  - Script env: `API_URL` (default http://localhost:4000), `DOGFOOD_AUDIT_TIMEOUT_SECONDS`, `DOGFOOD_UPLOAD_TIMEOUT_SECONDS`, `DOGFOOD_REPORT_DIR`, `DOGFOOD_PROFILE`. Optional; could be added to `.env.example` as comments.
- Required package scripts (the workflow calls them): `pnpm --filter @audit/api build` and `start`; `pnpm --filter @audit/ingest-worker start`; `pnpm --filter @audit/audit-worker start`. Package names are `@audit/api`, `@audit/ingest-worker`, `@audit/audit-worker` as of now.
- `scripts/build-scanner-images.sh` is called with `gitleaks trivy semgrep`; keep the names in sync with `workers/scanners/*`.
- If the integrator hardens the API (login/signup throttle, MFA), signup must still return the session cookie without MFA; the script uses `POST /v1/auth/signup` only, never login.
- Branch protection: do NOT make this job a required check (nightly, heavy, depends on external DB downloads).

## API contract the script relies on
`GET /v1/auth/csrf`, `POST /v1/auth/signup` (cookie `audit_session`, CSRF cookie `audit_csrf` echoed as `x-csrf-token`), `POST /v1/projects`, `POST /v1/projects/:id/uploads` (multipart field `file`), `GET /v1/uploads/:id` (status `accepted`/`rejected`/`error`), `POST /v1/audits/plan`, `POST /v1/audits`, `GET /v1/audits/:id` (modules[].status, progress), `GET /v1/security/secrets?projectId=` (findings[].evidenceMasked), `POST /v1/reports` `{auditId, format}`, `GET /v1/reports/:id/link` (relative `url`, resolved against `API_URL`), then GET of that url with the session cookie. Report formats used: `json`, `html`. If F changes any of these, update the script.

## Assertions (exit 1 on failure, 2 on unexpected error)
Upload accepted; audit `completed` or `completed_partial`; no module `error`; every secrets `evidenceMasked` matches `^[A-Za-z0-9_-]{0,4}[*]{12}$`; JSON report has `modulesNotAssessed` and non-empty `limitations`; HTML contains `Modules not assessed` and `Limitations and assumptions` and no `<script`. Output is counts and status words only.

## Notes and uncertainties
- The ZIP is `git archive HEAD`, so uncommitted/untracked files are not audited. `.git` is not in the archive, so "secrets in git history" will be not assessed (known, Phase 2).
- The repo contains deliberate fake secrets in `fixtures/`; findings are expected, so the script asserts masking, not "zero findings".
- ZIP size limit (`INGEST_LIMITS.maxZipBytes`) was not checked against this repo's archive size; a rejection prints the rejection code.
- Docker-in-runner: workers run on the runner and use its Docker daemon with absolute host paths (works on GitHub-hosted `ubuntu-latest`; self-hosted or containerised runners unverified). Image tags `postgres:16`, `redis:7`, MinIO and ClamAV/Trivy are as in the existing compose/scripts (pins still TODO).
- `actions/upload-artifact@v4` is used with a major tag, consistent with other workflows; pin by SHA if the repo policy requires it.
- Service logs are uploaded only on failure (3 days) because they may name scanned files.
