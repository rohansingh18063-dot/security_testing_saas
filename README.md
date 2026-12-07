# Audit Platform

A security and quality audit SaaS. Upload a ZIP of a JS/TS or Python project, see what will and will not be checked, then get findings, a coverage view and a report from real scanner data.
Scanners (gitleaks, trivy, semgrep, and the Phase 2 code-quality/architecture scanner) run in sandboxed containers and only read the code; they never execute it.

> **Status:** nothing has been installed, built or tested yet. Sprints 0-12 are written (Sprints 6-12 as one parallel wave) ahead of the first `pnpm install`; see [`docs/sprints-6-12-status.md`](docs/sprints-6-12-status.md).

## Repo layout

| Path | Package | Purpose |
| --- | --- | --- |
| `apps/api` | `@audit/api` | Backend API. Modules include auth with TOTP MFA (`auth/mfa`), findings engine (`findings`), coverage and scores (`overview`), audit compare (`audit-compare`), reports with signed links (`reports`), settings, audit log and retention (`org-settings`), and the AppSec and Infrastructure pages' data (`security-modules`); SQL migrations 0001-0034 in `apps/api/db/migrations` (0021-0034 are Phase 3-7). Phase 2 adds `github` (App link, browse, sync, webhook), `architecture` (module 09 and 10 data), `api-inventory` (module 03 and 04 data), `suppressions` (suppressions, baseline, standards, snapshot diff, manifests) and `sarif` (SARIF export) |
| `apps/web` | `@audit/web` | Web frontend: Overview, Coverage, Risk and trends, Findings, Security (Secrets, Dependencies, AppSec, Infrastructure), History and compare, Projects and tech inventory, Reports, Settings (policy, retention, members, audit log, account security) |
| `packages/shared` | `@audit/shared` | Shared types (finding contract) and Phase 2 contracts: GitHub API, ingest tree rules, secrets history, architecture, API inventory, DB schema, suppressions, standards views, snapshot diff, incremental scan rules, SARIF |
| `packages/detector` | `@audit/detector` | Stack detection (languages, frameworks, infra) over a file listing |
| `workers/ingest-worker` | | Consumes the `ingest` queue; validates and scans uploaded ZIPs |
| `workers/audit-worker` | `@audit/audit-worker` | Consumes the `detect` and `audit-run` queues; runs stack detection and audit modules |
| `workers/scanners` | `@audit/scanners` | Scanner adapters and sandboxed runners. Phase 2: `quality/` (image for modules 09 and 10), `gitleaks/Dockerfile.git` (history scan), `semgrep/targets.sh` (targeted scans), quality, architecture and API-route adapters |
| `workers/sandbox-runner` | `@audit/sandbox-runner` | Phase 4 Mode B runner (customer code execution in a gVisor sandbox). Disabled by default (`SANDBOX_WORKER_ENABLED`, `FEATURE_MODE_B_ENABLED`); needs gate G4; image in `infra/sandbox/image` |
| `workers/live-runner` | `@audit/live-runner` | Phase 5 live-target tool wrappers and parsers (Lighthouse, ZAP baseline passive only, axe, k6); images in its subfolders. Disabled by default (`FEATURE_LIVE_SCAN_ENABLED`); needs gate G5 |
| `workers/github-clone` | | Phase 2 container that clones one pinned GitHub commit and builds the snapshot tarball and history bundle (built by `build-scanner-images.*`; never run in CI) |
| `scripts/` | | Helper scripts, including `build-scanner-images.*` (builds the scanner images; builds only, runs nothing), `test-semgrep-rules.*` (`semgrep --test` for our rules), `accuracy-secrets.*`, `accuracy-deps.*`, `accuracy-appsec.*` (score scanner output against fixture ground truth), `dogfood-audit.*` (audits this repo with the platform; also run nightly by `.github/workflows/dogfood.yml`) and `trivy-update-db.*` (downloads the Trivy vulnerability database into `TRIVY_CACHE_DIR`; the only step that needs network, scans run offline) |
| `rules/fix-templates` | | Phase 4 deterministic fix templates (JSON data with a closed set of edit operations, tested by `apps/api` `fix-templates.spec.ts`) |
| `rules/semgrep` | | Our own Semgrep rules for AppSec (JS/TS and Python, one rule per file) with annotated test files in `rules/semgrep/tests`; Phase 2 adds `api-routes/` (route discovery for Express, Fastify, NestJS, Next.js, Flask, FastAPI) tested from `tests/api-routes`; no third-party rulesets. Phase 3-7 adds `auth`, `errors`, `reliability`, `ai-security`, `test-audit` (rule ids `t2-*`, modules 02, 11, 19, 20, 12) and `breadth/java`, `breadth/go`, each with its own `tests/` folder |
| `tests/` | | Standalone suites: `tenant-isolation` (row-level security matrix, needs all migrations 0001-0019; includes the Phase 2 `github-*` files) and `ingestion-corpus` (hostile archives) |
| `infra/` | | docker-compose for local Postgres, Redis, rustfs (S3), and Postgres role setup; Phase 4 `infra/sandbox` (Mode B image, seccomp and AppArmor profiles, registry proxy, escape suite; never run in CI) |
| `tools/accuracy-harness` | `@audit/accuracy-harness` | Scores scanner output against fixture ground truth |
| `tools/ai-metrics` | `@audit/ai-metrics` | Phase 3 scores AI triage against fixture ground truth (false-positive reduction, repeatability); reads JSON only, no network |
| `fixtures/` | (not in workspace) | Intentionally vulnerable sample apps with ground truth; Phase 3 adds `injection-corpus` (hostile inputs for the AI context builder) |
| `docs/` | | Specifications, plans, decision records (`docs/decisions`), sprint status files, `docs/integration` (per-agent integration notes and integration logs) and `docs/phase2` (what moved where, incremental scans, the CI gate scoping note) and `docs/phase37` (Phase 3-7: what moved where, builder notes in `docs/phase37/notes`; gate and decision documents such as `docs/sandbox-gate-G4.md`, `docs/live-gate-G5.md`, `docs/llm-gateway.md`) |

## Phases 3-7 (merged, all risky features OFF)

AI triage and explanations, T2 modules, Mode B sandbox and remediation, GitHub write, live-target scans, advisory modules and readiness, PDF reports, SSO and RBAC, tenant keys, billing, notifications, monitoring and compliance are merged but disabled by default: `FEATURE_AI_ENABLED`, `FEATURE_MODE_B_ENABLED`, `FEATURE_REMEDIATION_WRITE_ENABLED`, `FEATURE_LIVE_SCAN_ENABLED` and `FEATURE_BILLING_ENABLED` are all unset/false and the matching routes answer 503. Gates G3 to G6 are not met; do not enable a flag outside local fixtures. See [`docs/phase37/README.md`](docs/phase37/README.md), decision records D-2026-33 to D-2026-45 in `docs/decisions` and [`docs/OWNER-DECISIONS.md`](docs/OWNER-DECISIONS.md) Part 5.

## Local services (future)

Once the docker-compose file is in place and you are ready to run things:

1. Copy `.env.example` to `.env`.
2. Start postgres, redis, s3 (rustfs) and s3-init with docker compose.
3. `pnpm install`, then `pnpm dev`.
4. For dependency audits: build the scanner images, then run `scripts/trivy-update-db.*` once (and regularly; the audit page shows how old the database is). Without the database the Dependencies module reports an error instead of a result.
5. Phase 2 images: `scripts/build-scanner-images.*` also builds `audit-scanner-quality:local` (modules 09 and 10; `SCANNER_IMAGE_QUALITY`), `audit-scanner-gitleaks-git:local` (secrets in git history; `SCANNER_IMAGE_GITLEAKS_GIT`) and `audit-github-clone:local` (GitHub ingest; `GITHUB_CLONE_IMAGE`). The GitHub ingest queue worker starts only when the audit worker runs with `GITHUB_INGEST_ENABLED=true` (it also needs `CLAMAV_DB_DIR` and the ClamAV image; use absolute paths for directories that are bind-mounted). The worker never receives GitHub App credentials.

Requires Node 20 (see `.nvmrc`) and pnpm 9.

## Docs

See [`docs/`](docs/) for all specs. Start with [`docs/14-phase1-solo-build-plan.md`](docs/14-phase1-solo-build-plan.md) (Sprint 0 is the current step).
