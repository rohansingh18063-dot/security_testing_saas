# @audit/audit-worker

Trusted host process for Sprint 3. It consumes two BullMQ queues:

- `detect`: downloads a snapshot, runs `@audit/detector` on it, posts the result to the API.
- `audit-run`: fetches the run spec, runs the selected modules one at a time, reports status and heartbeats, then calls finish.

## Design points

- **No database credentials, by design.** The worker only knows Redis, the object store and the API's internal URL. All state changes go through `/v1/internal/*` using the job's own scoped `x-worker-token`. A compromised worker cannot read another tenant's rows.
- **Untrusted input.** The snapshot tarball is our own output but is treated as hostile data. Extraction (`src/workspace.ts`) keeps regular files and directories only, rejects symlinks, hardlinks, devices, absolute paths and `..`, caps entry count and total bytes, and forces file mode 0644 inside a 0700 temp dir that is removed in `finally`.
- **The detector parses files as data and never executes them.** No scripts, install hooks or imports from the audited project are ever run.
- **Honesty.** Modules 06 (Secrets), 05 (Dependencies), 01 (AppSec) and 13 (Infrastructure) have scanners; any other selected module has no scanner. A selected module without a runner is reported `not_assessed` with reason code `module_not_implemented` ("Not built yet - planned for Phase N"). It is never reported as passed.
- **Retries.** Only `infra` errors are retried (see `RETRY` in `@audit/shared`). `tool` and `timeout` errors become module status `error`. Unknown thrown errors are treated as `tool` and their text is not forwarded.
- **Cancel.** Status and heartbeat responses carry `cancelRequested`. On cancel the running module's `AbortSignal` fires and the remaining modules are marked cancelled.
- **Concurrency.** Modules run sequentially in Sprint 3 (parallelism is a TODO in `src/jobs/audit-run.ts`).

## Plugging in a module (Sprint 4+)

Implement `ModuleRunner` from `src/runner.ts` and register it in `src/runners/index.ts`:

```ts
registry.set('06', secretsRunner);
```

Call `ctx.workspaceDir()` only if you need files (the snapshot is extracted lazily, once per audit). Honour `ctx.signal`. Throw `ModuleError('infra' | 'tool' | 'timeout', message)`; the message is stored, so keep it free of file names and secrets. Also add the module id to `IMPLEMENTED_MODULES` in `@audit/shared`, otherwise the plan will not schedule it.

## Configuration

`REDIS_URL`, `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` are required. Optional: `S3_REGION`, `S3_BUCKET_WORKSPACES` (`workspaces`), `S3_BUCKET_REPORTS` (`reports`), `API_INTERNAL_URL` (`http://localhost:4000`), `AUDIT_TMP_DIR` (`./.cache/audit`), `DETECT_CONCURRENCY`, `AUDIT_CONCURRENCY`, `HEARTBEAT_INTERVAL_SECONDS`.

## Run

```
pnpm --filter @audit/audit-worker start
pnpm --filter @audit/audit-worker test
```

Unverified until a first build: the node-tar option names used in `extractSnapshot` (`fmode`, `dmode`, `preservePaths`) against the installed version.

## Secrets module (06, Sprint 4)

`src/runners/secrets.ts` runs gitleaks in a hardened container and posts the findings to `POST /v1/internal/audits/:id/findings`.

- **Scanner images must be built first** with `scripts/build-scanner-images` (default image `audit-scanner-gitleaks:local`). If the image is missing the module ends in `error` (tool) with "Scanner image not built"; it is never reported as passed.
- **Sandbox** (`src/sandbox/container.ts`): `--network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 1g --cpus 1 --user 65532:65532`, `/tmp` as a `noexec` tmpfs, the workspace mounted read-only at `/scan`, a per-run output dir at `/out` (mode 0777 inside a 0700 job dir, removed afterwards). Spawned with an argument array, `shell:false`. On timeout or cancel the named container is killed explicitly.
- **No secret value is ever handled.** gitleaks runs with `--redact` (the worker never sees values), the adapter from `@audit/scanners` drops Secret/Match/Line and emits only the fixed mask, the API re-validates, and the database has a CHECK constraint. The runner logs counts, ids and durations only.
- **Honest scope.** ZIP uploads exclude `.git/`, so git history is not assessed. The module summary carries `gitHistoryAssessed: false`; the API and UI show "Secrets in git history" as not assessed.
- **Errors.** Docker unreachable: `infra` (retried). Timeout: `timeout`. Missing image, non-zero scanner exit, missing or unparseable report, API 4xx: `tool`. Stderr and parser messages are never forwarded.

Extra variables: `SCANNER_IMAGE_GITLEAKS` (`audit-scanner-gitleaks:local`), `DOCKER_BIN` (`docker`). The worker host needs the docker CLI and daemon access.

## Dependencies module (05, Sprint 5)

`src/runners/dependencies.ts` runs Trivy (vulnerabilities, licenses, SBOM) in the same hardened container and posts to `POST /v1/internal/audits/:id/dependencies`, `.../findings` and `.../artifacts`.

- **Download the vulnerability DB first.** The scan container has no network. Run `scripts/trivy-update-db` (the only network-enabled step); it fills `TRIVY_CACHE_DIR` (default `./.cache/trivy`, layout `db/trivy.db` + `db/metadata.json`). The runner mounts that directory read-only at `/db-ro`; the image's `scan.sh` copies it into the `/tmp` tmpfs (512m) because Trivy needs a writable cache. A missing DB ends the module in `error` (tool): "Vulnerability database not downloaded. Run scripts/trivy-update-db". It is never a clean result.
- **DB freshness is reported.** `db/metadata.json` (`UpdatedAt`, `DownloadedAt`, `Version`) is read defensively (64 KiB cap) and posted with the scan; the summary carries `dbUpdatedAt` and `dbAgeDays`. The API and UI turn it into fresh (<= 3 days), aging (<= 7), stale or unknown.
- **Honest scope.** Exact versions come only from lockfiles (`package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `requirements*.txt`, `Pipfile.lock`, `poetry.lock`, `uv.lock`). An ecosystem is `assessed` only if a lockfile exists and Trivy reported a result for it. If any detected ecosystem is not assessed, the module outcome is `not_assessed` with reason code `no_lockfile`, but data for the assessed ecosystems is still stored. No manifest at all gives `not_applicable` (`stack_not_applicable`).
- **Order of delivery.** dependencies, then findings (2000 per request), then the SBOM: validated (CycloneDX, <= 50 MiB, sha256), uploaded by the worker to `S3_BUCKET_REPORTS` at `tenants/<orgId>/audits/<auditId>/sbom.cdx.json`, then registered with the API (which recomputes and checks that key). An invalid or missing SBOM does not fail the scan; the summary says `sbom: false` with `sbomError`.
- **No package data in logs.** Counts, ids and durations only. Findings carry no evidence snippet and no raw advisory payload.
- **Errors.** Docker unreachable, S3 upload failure, API delivery failure: `infra` (retried; all posts are idempotent). Timeout: `timeout`. Missing image or DB, non-zero scanner exit, missing or unparseable report, API 4xx: `tool`.

Extra variables: `SCANNER_IMAGE_TRIVY` (`audit-scanner-trivy:local`), `TRIVY_CACHE_DIR` (`./.cache/trivy`), `S3_BUCKET_REPORTS` (`reports`; the S3 credentials are the ones already required above).

Unverified until a first build: the exact return shape of `parseLicenses` from `@audit/scanners` (the runner accepts either the merged inventory or a list of `{ name, licenses }`), the Trivy `metadata.json` field names, and whether a Linux host can read `/out/trivy.json` and `/out/sbom.cdx.json` written by uid 65532.

Unverified until a first build (Secrets): reading `/out/gitleaks.json` on a Linux host (file owner/mode set by the container user 65532), and whether `@audit/scanners` (raw `.ts` exports reaching into `workers/scanners/*/src`) type-checks under this package's `rootDir`.

## AppSec (01) and Infrastructure (13)

- **AppSec** (`src/runners/appsec.ts`): semgrep in the same hardened container with the repository's own rules from `RULES_DIR` (default `./rules/semgrep`) mounted read-only at `/rules`. Image: `SCANNER_IMAGE_SEMGREP` (`audit-scanner-semgrep:local`). A missing image or rules folder ends the module in `error` (tool), never clean. No JS/TS/Python files gives `not_applicable`.
- **Infrastructure** (`src/runners/infra.ts`): the trivy image in `config` mode (container command `config`, report `/out/trivy-config.json`, no vulnerability DB). Uses `SCANNER_IMAGE_TRIVY`. No Dockerfile, Compose, Terraform, Kubernetes or CI files gives `not_applicable`.
- Both post findings before returning `completed`, drop `raw` (and `evidence` for 13) and log counts, ids and durations only.
- Build all images with `scripts/build-scanner-images` (gitleaks, trivy, semgrep). Rebuild trivy after the config-mode change.
