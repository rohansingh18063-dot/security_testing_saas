# Known unknowns: unverified pins and assumptions

Original date: 2026-11-30. First real install, build, test and Docker run: 2026-12-01 (reports in docs/test-run/, summary in docs/test-run/SUMMARY.md). The section "First-run status" below says, per item, VERIFIED, WRONG or STILL OPEN, and it overrides the older tables further down. The older tables are kept as the original checklist; where a row is not mentioned in the status section, treat it as STILL OPEN.

Paths are relative to c:\saas_TESTING.

## First-run status (2026-12-01)

Environment of the run: Windows 11, Node v24.12.0 (project targets 20 LTS; no code needed 20), pnpm 9.0.0, Docker Desktop engine 29.9.2. Linux was not tested. Nothing was run against a real GitHub App, a real browser or a real object store of the intended type.

### VERIFIED

| Item | Real result | Evidence |
|---|---|---|
| Workspace install and every package.json pin | `pnpm install` resolved all 10 workspace projects with no pin changed (argon2 0.41.1 loads on Node 24 and hashes argon2id). pnpm-lock.yaml now exists. The two out-of-workspace folders install with `--ignore-workspace`; the only message is "Ignored build scripts: esbuild", harmless | phase2-base.md, p2-api-core.md, p10-db-isolation.md |
| Base images that exist | gitleaks v8.21.2, distroless static-debian12:nonroot, trivy 0.58.1, semgrep 1.95.0, node:20.18.1-alpine3.20, postgres:16, redis:7 all pull. Digests recorded for the four scanner bases (gitleaks sha256:0e99e882..., distroless sha256:afa5c872..., trivy sha256:ab70a022..., semgrep sha256:30e6afa9...; full values in d2-images-scanners.md) but NOT yet added to the FROM lines | d2-images-scanners.md, docker-ingest.md |
| Gitleaks flags and redaction | `gitleaks dir`, `--config --report-format --report-path --redact[=100] --no-banner --exit-code` exist. `--redact=100` redacts fully: no fixture secret or fragment in any report field | d2-images-scanners.md |
| Gitleaks report shape | RuleID, File, StartLine, Secret and Match "REDACTED", Fingerprint, Entropy, Tags as the adapter expects. Rule ids seen: stripe-access-token, slack-bot-token, generic-api-key, github-pat | d2-images-scanners.md |
| Trivy flags, cache layout, metadata.json | `--skip-db-update --skip-java-db-update --offline-scan --list-all-pkgs --format cyclonedx --scanners` exist; `trivy config --skip-check-update` exists. `.cache/trivy/db/trivy.db` (1.8 GB) and metadata.json with Version, NextUpdate, UpdatedAt, DownloadedAt (names confirmed) | d2-images-scanners.md |
| Trivy deps and config JSON shapes | Match the adapters (Results[].Class/Type, Packages[].Relationship, Vulnerabilities[], Misconfigurations[].AVDID/ID/Status/Severity/CauseMetadata.StartLine). `trivy config` works offline with checks embedded in the binary, no bundle download needed. CycloneDX is 1.6 | d2-images-scanners.md, r2-e2e.md |
| Semgrep 1.95.0 CLI and JSON | `--config --json --output --metrics=off --disable-version-check --test` work. JSON top-level keys: errors, interfile_languages_used, paths, results, skipped_rules, version (no rule count, as assumed). `semgrep --test` passes 21/21 for rules/semgrep with the existing annotation convention | d2-images-scanners.md |
| Docker flags for the ingest sandbox | uid 65532, read-only root, no network (ENETUNREACH), writable /out on bind mounts: confirmed on Docker Desktop for Windows. Linux still open | docker-ingest.md |
| Ingest sandbox and ClamAV images | Build and run. ClamAV 1.4.7 flags `--database --recursive --infected --no-summary --stdout --max-filesize --max-scansize` exist; main.cvd, daily.cvd, bytecode.cvd in CLAMAV_DB_DIR; EICAR detected (Eicar-Test-Signature); valid ZIP accepted, `../../evil.txt` rejected `path_traversal` | docker-ingest.md |
| Hostile-ZIP behaviour (yauzl 3) | Corpus 56/56 after fixes. Real behaviour found: yauzl does not verify CRC-32 (own CRC check added); yauzl `validateEntrySizes` masked `encrypted_entry` (plan phase now opens without it). Windows reserved names are now rejected | ingest.md |
| Migrations 0001-0020 apply, twice | First run applies all, second run "database is up to date". Postgres 16 supports `NULLS NOT DISTINCT`. Roles and passwords in .env.example match 00-roles.sql | p10-db-isolation.md, phase2-db.md |
| FORCE RLS, transaction-local set_config, SECURITY DEFINER hardening, 0006/0007 same-org triggers | Tenant isolation suite 955/955 (17 files). Unset and empty contexts give no access. No RLS assertion weakened | p10-db-isolation.md, phase2-db.md |
| zod 3.25 `z.record(enum)` typing | Infers a Partial; replaced by an explicit z.object of the 8 statuses | phase2-wire-shared.md |
| shared dual ESM + CJS build (tsup) | Produces index.js/.cjs/.d.ts/.d.cts; needed `lib: ["DOM"]` in tsconfig. Next 15 builds against it (40 routes) with no `transpilePackages` | shared-detector.md, phase2-web.md |
| Next 15 + React 19 + Tailwind 3 build | `next build` succeeds | web.md, phase2-web.md |
| Static CSP (middleware only) | Static check only: nonce + strict-dynamic, no unsafe-inline, no production unsafe-eval; progress bars use native `<progress>`. Browser check still open | web.md, phase2-web.md |
| BullMQ `maxRetriesPerRequest: null`, S3 `forcePathStyle` | Present in code and used by the end-to-end run | audit-worker.md, r2-e2e.md |
| RFC 6238 TOTP vectors | totp.spec.ts passes | p2-api-core.md |
| End-to-end flow on the real stack | 84 checks, 83 pass; the 1 fail was the smoke script's own bad call (fixed, not re-run). Upload, validator, ClamAV, detect, audits (modules 01, 05, 06, 13), SSE, findings, reports, signed links, deletion worker, internal endpoints 401 without token, no fixture secret in any response | r2-e2e.md |
| Accuracy gates for Secrets and Dependencies | 9 of 9 each, 0 false positives, after changing gitleaks.toml and bumping safe-* pins | docs/accuracy/phase1-baseline-summary.md |

### WRONG (and what it is now)

| Item | What it is now |
|---|---|
| minio/minio and minio/mc tags (RELEASE.2025-04-...) | Not pullable (pull access denied; quay.io also 401). Resolved in compose: `s3` (rustfs/rustfs:latest, container audit-s3-rustfs) and `s3-init` replace them, per D-2026-32 (Proposed). Owner must confirm and pin a digest; `s3-init` image (chainguard minio-client) pullability unchecked |
| clamav/clamav:1.4.1 | Tag does not exist. Now 1.4.7 (Dockerfile and clamav-update-db scripts) |
| Host ports 5432, 6379, 9000/9001 in compose and .env.example | The owner's own Postgres and Redis use 5432/6379. Now 55432, 56379, 59000, 59001 (env S3_API_HOST_PORT / S3_CONSOLE_HOST_PORT) on 127.0.0.1; compose project name `audit` |
| Trivy `cp -R` of the DB into a 512m /tmp tmpfs | Failed: trivy.db is 1.8 GB and Trivy opens it read-write. scan.sh now copies it to /out/.trivy-cache (removed on exit); /out needs about 2 GB free; a scan takes about 50 s on Docker Desktop |
| Semgrep rule YAML (4 files in rules/semgrep/js-ts, and api-routes/fastify.yml) | Unquoted `pattern:` scalars were invalid YAML, so every scan and `--test` died. Quoted. Three rule logic bugs fixed (csrf cookie exemption, dangerouslySetInnerHTML sanitiser, Python SQL constants). starter.yml is now `rules: []` |
| Semgrep rule id and severity as the adapter assumed | check_id carries a path prefix (`rules.js-ts.<id>`); `extra.severity` is only ERROR/WARNING and our `extra.metadata.severity` is ignored; taint findings can be reported twice. Adapter not changed for these (see STILL OPEN) |
| Gitleaks default rules find the fixture secrets | Only 4 of 9 at first (low-entropy fake values, "example" stopword). Custom gitleaks.toml now gives 9 of 9 |
| "Safe" fixture pins are advisory-free | Not on the Dec-2026 DB: lodash, Flask, next pins had advisories. Bumped (lodash 4.18.x, Flask 3.1.3, next ^15.5.29). Results move with the DB date |
| Relative paths from .env.example (./.cache/...) for workers | Fail as docker bind-mount sources unless the worker cwd is the repo root. audit-worker main.ts now resolves AUDIT_TMP_DIR and CLAMAV_DB_DIR to absolute paths; INGEST_TMP_DIR, TRIVY_CACHE_DIR and RULES_DIR still need absolute values or cwd = repo root |
| clamav-update-db.ps1 parameter -Db | Clashed with the -Debug alias; renamed -DbDir |
| build-scanner-images.ps1 on Windows PowerShell 5.1 | docker stderr progress was a terminating error; fixed |
| 0010 grants | finding_transition_allowed had no EXECUTE for audit_app, so every finding status update failed (42501). Fixed by editing 0010 in place (safe only on fresh databases) |
| Root `.dockerignore` | Missing: COPY packages/shared copied Windows node_modules into the image. Added |
| "Sprint 1 CI check expects exactly 14 applied migrations" | Stale since 0015. CI now compares the applied list with the files on disk, no count |

### STILL OPEN

| Item | Blocker or next check |
|---|---|
| Base images pinned by digest; Node 20 end-of-life (April 2026) versus Node 24 used locally; pnpm@9.0.0 patch level; GitHub Actions majors (checkout, setup-node, pnpm/action-setup v4, upload-artifact v4) | Owner decision. Digests above are ready to paste |
| CI workflows themselves | YAML-parsed and paths checked; never executed on GitHub runners |
| Linux behaviour (uid 65532 output ownership, bind-mount permissions, Docker flags, output dir mode 0o777) | Only Windows Docker Desktop tested |
| Real-browser checks: cookies across ports 3000 and 4000, CORS credentials, SameSite, EventSource through proxies, CSP console with Mermaid, `<progress>` styling | No browser run; HTTP-level e2e only |
| /v1/audit-compare with valid base and head | Smoke script fixed, not re-run |
| Module 01 accuracy gate | FAIL on vuln-next-blog (0.67); overall 13 of 14, precision 0.81. VN-007 (missing authz check) is undecidable by pattern. Hard-coded credentials are reported twice (module 01 and 06) because the semgrep adapter labels everything module 01; route CWE-798 to module 06 |
| Module 13 accuracy | Not scanned in the baseline; 2 issues per vuln fixture unconfirmed; no accuracy script |
| api-routes semgrep rules (module 03) | The accuracy agent saw parse errors in the other api-routes files (`import ... from $PKG`, `from flask import ...`). Later wiring runs them as suite 2 of `scripts/test-semgrep-rules`, but no report records a run. Re-run the script |
| Semgrep adapter: prefixed rule ids, ignored metadata.severity, duplicate taint findings; `extra.lines` and Trivy `CauseMetadata.Code.Lines[].Content` contain source text | Adapters and mappers not edited; masking must cover them |
| tests/ingestion-corpus speed (about 90 s; random-bytes and plain-text cases 17 to 18 s each) | Not investigated |
| Windows Defender deletes EICAR on host paths | Automated infected-file tests on this machine need a Defender exclusion or a Docker volume |
| Retention semantics | Sweeper lists a project if ANY object is older than the cutoff and deletes the whole source; manual sweepOrg uses the newest object. A queued deletion can stay stuck if the process dies 1.5 s after the finish hook; no reconciler |
| Deletion of the history bundle (`snapshots.history_object_key`) and the manifest object (`<snapshotUuid>.files.json`) | NOT done: privacy-critical (plan step 14) |
| ProjectDto mapping of commitSha, branch, autoSync (plan step 14b) | Not done; SyncPanel shows defaults |
| GitHub integration against a real GitHub App (token endpoints, 422 on permissions, `git checkout-index` on a bare repo, `git bundle create` from a shallow repo, branch names with "/", webhook shapes); audit-github-clone and gitleaks-git images | Never built or run against GitHub. Installation ownership is still "first link wins" (0020 unique index only); blocker for real customers |
| Secrets-history scan end to end | API getRunSpec now returns historyObjectKey, but no real GitHub snapshot exists; not run |
| Quality (09) and Architecture (10) scanner image (dependency-cruiser 16.8.0, madge 8.0.0, TypeScript 5.6.3, no lockfile) | Not built in this run; image build in CI is manual-dispatch only |
| Mermaid 11.12.3 options (maxTextSize, maxEdges, htmlLabels) | Pinned and builds; behaviour not checked in a browser |
| Incremental scans | Not wired (no incremental-base endpoint); module 01 is always full |
| SARIF_SCHEMA_URL, 365-day suppression cap, OWASP API 2023 map | Human and specialist review |
| Argon2 parameter claims (OWASP minimum, hash time) | Not timed on the target VM |
| Double-submit CSRF sufficiency, review dates, doc cross-checks, EU CRA question | Owner and counsel |
| Version alignment (two TypeScript versions, vitest versions, zod copies, @types/node, bullmq and S3 SDK ranges between api and workers) | Install works; alignment not audited |
| Axe accessibility test | Does not exist |
| jest "worker failed to exit gracefully" in parallel mode | Not investigated; use `--runInBand` |
| github_webhook_purge lets any tenant session purge old rows of the global webhook dedupe table | Owner review |

Original checklist follows. Where it contradicts the section above, the section above wins.

## Container images (pull and record digests)

| Item | Where | Check |
|---|---|---|
| postgres:16 | infra/docker-compose.yml | Floating tag. Pin a minor version and digest |
| redis:7 | infra/docker-compose.yml | Floating tag. Pin a minor version and digest |
| rustfs/rustfs:latest | infra/docker-compose.yml (TODO in file) | Pin a digest; confirm licence and S3 feature coverage (multipart, presign) |
| cgr.dev/chainguard/minio-client:latest | infra/docker-compose.yml (TODO in file) | Pullable? Pin a digest |
| node:20.18.1-bookworm-slim | apps/api/Dockerfile (TODO in file) | Exists? Still the right Node 20 patch? Add digest |
| ghcr.io/gitleaks/gitleaks:v8.21.2 | workers/scanners/gitleaks/Dockerfile (TODO) | Exists? Add digest |
| gcr.io/distroless/static-debian12:nonroot | workers/scanners/gitleaks/Dockerfile (TODO) | Exists? Add digest |
| semgrep/semgrep:1.95.0 | workers/scanners/semgrep/Dockerfile (TODO) | Exists? Add digest |
| aquasec/trivy:0.58.1 | workers/scanners/trivy/Dockerfile (TODO); scripts/trivy-update-db.sh and .ps1 | Exists? Same tag in all three places? Add digest |
| Trivy environment variables in run scripts | scripts/run-scanner.sh, run-scanner.ps1 (TODO verify on first run) | Confirm names against the pinned Trivy version |

## Tooling and CI

| Item | Where | Check |
|---|---|---|
| pnpm@9.0.0 | root package.json "packageManager" | Likely an old patch; pick the current 9.x or 10.x and update. CI's pnpm/action-setup reads this |
| Node >=20 / node-version 20 | root package.json, ci.yml | Node 20 end-of-life is April 2026 per the Node release schedule (from memory); consider 22 LTS |
| actions/checkout@v4, actions/setup-node@v4, pnpm/action-setup@v4 | .github/workflows/ci.yml | Current major versions? |
| pnpm-lock.yaml missing | CI uses --frozen-lockfile | First `pnpm install` creates it; commit it |
| ajv ^8.17.1 | root package.json (used by scripts/validate-fixtures.mjs) | Resolves; script runs |
| eslint ^9.14.0, typescript-eslint ^8.13.0, prettier ^3.3.3, typescript ^5.6.0 | root package.json | Resolve; no ESLint config exists yet for web, check the others |
| typescript 5.7.2 (api) vs ^5.6.0 (root, web, others) | package.json files | Two TypeScript versions may be installed; align |

## apps/api (exact pins, from memory)

| Item | Check |
|---|---|
| @nestjs/common, core, platform-express, testing 10.4.15; @nestjs/cli 10.4.9; @nestjs/config 3.3.0; @nestjs/swagger 8.1.0 | All published; peer ranges agree with each other |
| helmet 8.0.0, reflect-metadata 0.2.2, rxjs 7.8.1, zod 3.24.1 | Published |
| pg 8.13.1, @types/pg 8.11.10 | Published |
| tsx 4.19.2 | Published; runs db/migrate.ts |
| jest 29.7.0, ts-jest 29.2.5, @types/jest 29.5.14 | Published; compatible with each other |
| @types/node 20.17.10, @types/express 4.17.21 | Published |
| argon2 0.41.1 | Now declared in apps/api/package.json; version from memory. Native build: check it installs on Windows and in the Dockerfile (bookworm-slim) |
| Cookie parsing | Done by the hand-written parser in apps/api/src/auth/cookies.ts; no cookie-parser dependency. Check its edge cases |
| zod 3.24.1 (api, exact) vs ^3.23.8 (shared) | The error filter and ZodValidationPipe rely on structural use only, but two zod copies may still be installed; align |
| tests/tenant-isolation devDependencies (pg ^8.12.0, vitest ^2.0.0, tsx ^4.16.0) | Separate from the workspace; versions differ from apps/api; no lockfile yet |
| @audit/shared "workspace:*" | pnpm resolves it; shared is built first |

## apps/web, packages/shared, tools, workers

| Item | Check |
|---|---|
| next ^15.0.0, react ^19.0.0, react-dom ^19.0.0, @tanstack/react-query ^5.59.0 | Compatible set; Next 15 App Router with React 19 |
| tailwindcss ^3.4.14, postcss ^8.4.47, autoprefixer ^10.4.20 | Published; Tailwind 3 (not 4) is intended |
| vitest ^2.1.x (web, shared, tools, scanners; versions differ: ^2.0.0, ^2.1.0, ^2.1.8) | Align to one version |
| tsup ^8.3.5 (shared) | Published; builds dual ESM + CJS with .d.cts (D-2026-07) |
| zod ^3.23.8 (shared) vs 3.24.1 (api) | One zod copy only, or schemas may not interoperate; align |
| tools/accuracy-harness: now runs via tsx (`pnpm accuracy`), but `bin.accuracy` still points at ./dist/cli.js which is no longer built | Remove or fix the bin entry |
| eslint ^9.14.0, eslint-config-next ^15.0.0, @eslint/eslintrc ^3.1.0 (apps/web) | From memory; confirm they resolve and work together with FlatCompat |
| Next 15 + `@audit/shared` (workspace dist, ESM) in apps/web | Confirm it builds; if not, add `transpilePackages: ['@audit/shared']` |
| Static CSP removed from next.config.mjs; CSP now comes only from src/middleware.ts | Check in a browser that no script/style is blocked (nonce on inline styles, Tailwind) |
| @types/node ^20.14.0 (web, tools, scanners) vs 20.17.10 (api) | Align |

## Fixture dependencies (vulnerable ones are deliberately old)

| Item | Check |
|---|---|
| vuln-express-shop: express 4.16.0, lodash 4.17.15, minimist 1.2.0, sqlite3 5.1.7 | Each version exists; the known CVEs the ground truth lists really apply to these versions (check against OSV or the Trivy output before trusting the ground truth) |
| vuln-next-blog: next 12.2.0, jsonwebtoken 8.5.1, minimist 1.2.5, pg 8.11.3, react 18.2.0, typescript 5.3.3 | Same |
| safe-express-shop: express 4.21.2, lodash 4.17.21, minimist 1.2.8 | Really free of known advisories (run Trivy) |
| safe-next-blog: next ^15.2.4, jsonwebtoken ^9.0.2, isomorphic-dompurify ^2.9.0 | Exist; no advisories at the resolved versions |
| Fake secrets in fixtures (for example the vuln-next-blog JWT secret that looks like random hex) | Owner decision from the earlier review: keep realistic so scanners catch it, or make it obviously fake. Confirm no value is real |

## Assumptions in the decision records and Sprint 1 design

| Assumption | Where | Check |
|---|---|---|
| Argon2id 19456 KiB, 2 iterations, parallelism 1 is the OWASP minimum | D-2026-06; apps/api/src/auth/auth.service.ts | Compare with the current OWASP Password Storage Cheat Sheet (quoted from memory); time a hash on the alpha VM |
| Hash time is "tens of milliseconds" on a small VM | D-2026-06 | Measure. Not measured |
| FORCE ROW LEVEL SECURITY applies to table owners but not superusers or BYPASSRLS roles | D-2026-05 | PostgreSQL 16 docs, CREATE POLICY and ALTER TABLE; confirm with the isolation tests |
| set_config(..., true) is transaction-local and current_setting(..., true) returns NULL (or empty string) when unset | D-2026-05 | Test both unset and empty-string cases; policies must treat both as no access |
| SECURITY DEFINER with fixed search_path and REVOKE FROM PUBLIC is sufficient hardening | D-2026-05 | Review each function; test that audit_app cannot execute anything unintended |
| Roles and passwords in .env.example match infra/postgres/init/00-roles.sql | .env.example, infra | Compare after `docker compose up`; try connecting as each role |
| Init scripts run only on an empty Postgres volume | infra/docker-compose.yml comment | Documented Docker postgres behaviour; confirm when changing roles |
| Dual ESM + CJS output loads in both the Nest API (CJS) and Next (ESM) | D-2026-07 | `pnpm --filter @audit/shared build`, then typecheck and run api and web |
| One org per user, roles owner and member only | docs/14 section 2 | Product decision, already in the plan |
| Double-submit CSRF plus SameSite=Lax is enough for Phase 1 | D-2026-06 | Review against the Doc 05 CSRF requirement; consider signed tokens |
| Cookies across ports (web :3000, API :4000) behave as expected | D-2026-06 | Same site (localhost), different origin: confirm cookie sending, CORS credentials and SameSite in a real browser |
| Review dates (2027-01-15) | decisions | Based on a work start around 2026-12-07 (docs/14); adjust if the start moves |
| Doc 06 and Doc 07 content matches what was built | all Sprint 1 | Cross-check table names and endpoint shapes against docs 06 and 07 |

## Residual unverified facts from earlier docs

Docs 01 and 13 (section 9) list vendor and licence facts still unverified; see docs/01-research-parts/01f-verification-vendors.md. These are not Sprint 1 items, but must not be used in customer-facing material until confirmed.

## Sprint 2 additions (ZIP ingestion), 2026-11-30

Nothing installed or pulled. Versions read from the package.json files present at the end of Sprint 2 work; each is from memory and unchecked against a registry. Not present yet when read: no package.json under workers/clamav (it is a Dockerfile only). All the files named below did exist.

| Item | Where | Check |
|---|---|---|
| yauzl ^3.0.0, @types/yauzl ^2.10.3 | workers/ingest-sandbox/package.json | Published? v3 API (entry flags, `validateEntrySizes`, `strictFileNames`, `lazyEntries`) matches how validate.ts calls it; the @types package is for v2 and may not match v3 |
| yazl ^2.5.1, @types/yazl ^2.4.5 | tests/ingestion-corpus/package.json (test-only ZIP writer) | Published; builders can produce what the corpus needs, else rawzip.ts is used |
| busboy 1.6.0, @types/busboy 1.5.4 | apps/api/package.json (exact pins) | Published; multipart limits (`fileSize`, `files`) behave as the upload code assumes; the stream is consumed to the end on abort |
| bullmq 5.34.1 + ioredis 5.4.2 (api) vs bullmq ^5.8.0 + ioredis ^5.4.0 (ingest-worker) | apps/api/package.json, workers/ingest-worker/package.json | Published; different ranges may resolve to different copies. Align to one pin; BullMQ needs `maxRetriesPerRequest: null` on the worker connection (confirm in config) |
| tar ^7.4.0 | workers/ingest-worker/package.json | Published; options used by pack.ts (portable, filter, gzip) exist in v7; output is deterministic enough for tests |
| @aws-sdk/client-s3 and @aws-sdk/lib-storage 3.717.0 (api, exact) vs @aws-sdk/client-s3 ^3.600.0 (worker) | apps/api/package.json, workers/ingest-worker/package.json | Published; align versions; rustfs/MinIO need forcePathStyle (confirm in both clients); lib-storage Upload abort behaviour on size cap |
| tsx ^4.16.0, vitest ^2.0.0, typescript ^5.5.0 (worker, corpus, sandbox) vs 4.19.2 / 5.7.2 (api) | package.json files | Align (same issue as Sprint 0/1 rows) |
| zod ^3.23.0 (worker) vs ^3.23.8 (shared and api) | package.json files | api and shared aligned; raise the worker range to ^3.23.8 and confirm one zod copy; manifests cross package boundaries |
| 0006 trigger `projects_check_last_snapshot` (same-org/project check run as the caller under RLS) | apps/api/db/migrations/0006_projects_uploads.sql | Run tenant-isolation tests; confirm the audit_app role can SELECT snapshots inside the trigger and that no later migration needs a composite FK instead |
| Sandbox bundle is ESM copied as /app/cli.mjs; tsup banner supplies `require` for bundled yauzl | workers/ingest-sandbox/Dockerfile, tsup.config.ts | Build the image and run an archive through it |
| clamav/clamav:1.4.1 | workers/clamav/Dockerfile | Tag exists? Still supported (ClamAV 1.4 is an LTS line, from memory)? Add digest |
| node:20.18.1-alpine3.20 | workers/ingest-sandbox/Dockerfile | Tag exists? Node 20 end-of-life noted above; add digest |
| clamscan flags and exit codes, signature files (main.cvd, daily.cvd, bytecode.cvd) in CLAMAV_DB_DIR, and that the upstream image has /bin/sh | workers/clamav/scan.sh, scripts/clamav-update-db.* | Run `clamscan --help`; scan the EICAR string; check the update script's download source and that a missing DB is an error |
| Docker flags `--network none --read-only --cap-drop ALL --security-opt no-new-privileges --user 65532:65532`, noexec tmpfs, bind mounts on Windows paths | workers/ingest-worker/src/sandbox-runner.ts, scripts/run-ingest-sandbox.* | Confirm on Docker Desktop (Windows) and Linux; file ownership of output by uid 65532 and cleanup |
| ZIP library behaviour for hostile cases: overlapping entries, wrong declared sizes, encrypted flag, symlink mode bits in external attributes | validate.ts vs yauzl | Run the corpus; each case is expected, not observed |
| "Source compresses 3x to 10x; a 42 KB zip can expand to gigabytes" | D-2026-09 | General knowledge, unmeasured; measure on fixtures |
| INGEST_LIMITS values | packages/shared/src/ingest.ts, D-2026-09 | Provisional; calibrate (docs/13 section 8) |
| Internal endpoint is unreachable from outside | API deployment | Not enforced in code; needs a network rule at deploy time |
| Doc 04, 05, 06 and 07 match what was built for uploads, snapshots and the internal endpoint | all Sprint 2 | Cross-check table and endpoint shapes |

## Sprint 3 additions (audit engine), 2026-11-30

Nothing installed or pulled. Read from the package.json files present at the end of Sprint 3 work: packages/detector, workers/audit-worker, apps/api, packages/shared. Versions are from memory and unchecked against a registry.

| Item | Where | Check |
|---|---|---|
| packages/detector declares no `typescript` devDependency (it has a typecheck script); tsup ^8.3.5, vitest ^2.1.8, @types/node ^20.11.0 | packages/detector/package.json | Add typescript or confirm it resolves from the workspace root; align with the 5.5/5.7 split noted earlier |
| workers/audit-worker pins: bullmq ^5.8.0, ioredis ^5.4.0, tar ^7.4.0, @aws-sdk/client-s3 ^3.600.0, tsx ^4.16.0, vitest ^2.0.0, typescript ^5.5.0, zod ^3.23.8 | workers/audit-worker/package.json | Same alignment issue as Sprint 2 (api uses exact bullmq 5.34.1, ioredis 5.4.2, S3 3.717.0); one BullMQ copy matters because API and worker share queue names 'detect' and 'audit-run' |
| BullMQ worker connection needs `maxRetriesPerRequest: null` | workers/audit-worker/src | Confirm in the connection config |
| apps/api/package.json: no new dependency was added for SSE or worker tokens (Node `crypto` HMAC, existing ioredis for pub/sub) | apps/api/package.json | Confirm the code needs nothing else; a Redis subscriber needs its own connection separate from the publisher and from BullMQ |
| audit-worker does not list `@audit/detector` as ESM-only vs CJS; both packages are ESM with tsx | workers/audit-worker/package.json, packages/detector/package.json | Run `pnpm -r build` and start the worker; confirm workspace resolution of the dual build |
| tar extraction on the host rejects links and paths outside the work dir by default (tar v7 `strict`, `filter`) | workers/audit-worker/src | Test with a crafted tar; the snapshot is produced by the trusted ingest worker, but defence in depth is wanted |
| WORKER_TOKEN_SECRET minimum 32 chars enforced at boot; worker token cannot be replayed as an ingest token and vice versa | apps/api/src/worker-auth/worker-token.ts, env validation | Unit test both directions; check .env.example has a fake 32+ char value |
| Migration 0007 guard triggers mirror canTransitionAudit and canTransitionModule exactly | apps/api/db/migrations/0007_audits.sql, packages/shared/src/audit-state.ts | A test that walks every (from, to) pair against both |
| Audit BEFORE INSERT snapshot-belongs-to-project trigger runs as the caller under RLS | 0007_audits.sql | Same check as the 0006 trigger; tenant-isolation test with another tenant's snapshot id |
| SECURITY DEFINER functions audit_find_stale_modules and audit_find_overdue_audits are read-only, fixed search_path, executable only by audit_app | 0007_audits.sql | Confirm with `\df+`; test that another role cannot run them |
| EventSource through the Next dev server and any proxy (buffering, idle timeout, cookies across ports) | apps/web/src/lib/audits-api.ts, D-2026-13 | Real browser test; check X-Accel-Buffering and the 15 s heartbeat keep the stream open |
| Redis pub/sub notify after commit never reaches a subscriber before the row is visible | apps/api/src/audits/events | Test with a slow commit; subscribers must read the row, not trust the message |
| Module tier, mode, planned phase and profile membership read from Doc 03 headings and Doc 12 section 4 | packages/shared/src/modules.ts | Owner review against the docs; estimatedSeconds values are placeholders |
| Detector heuristics (frameworks, package managers, project type) are accurate on the six fixtures | packages/detector, fixtures/ | Run the detector over each fixture and compare with the fixtures' known stack (docs/accuracy) |
| Doc 04 section 5, 06, 07 and 09 section 4.3 match what was built | all Sprint 3 | Cross-check table names, endpoint shapes and states |
| audit_child_check_parent BEFORE INSERT trigger on audit_modules and audit_events (parent audit must be visible and same org) | 0007_audits.sql | Run tests/tenant-isolation/audits-cross-tenant.test.ts; confirm audit_app can SELECT audits inside the trigger |

## Sprint 4 additions (scanner framework and Secrets), 2026-11-30

Nothing installed or pulled. Read from workers/scanners/gitleaks/Dockerfile and workers/scanners/package.json (present). All Sprint 4 sources now exist; no new third-party pins beyond express 4.21.2 in apps/api (best guess for the version used by @nestjs/platform-express 10.4.15; align on first install).

| Item | Where | Check |
|---|---|---|
| gitleaks v8.21.2 image tag, not pinned by digest; distroless static-debian12:nonroot also unpinned | workers/scanners/gitleaks/Dockerfile | Pull, record both digests, add @sha256 to the FROM lines |
| `gitleaks dir` subcommand and flags --report-format, --report-path, --redact, --no-banner, --exit-code | Dockerfile (author's own comment says unverified) | Run `gitleaks dir --help` on first build |
| `--redact=100` (as written in the Dockerfile) means full redaction; the bare `--redact` form is assumed to mean the same | Dockerfile, D-2026-14 | Scan a fixture and grep gitleaks.json for the fake secret; check every field of the report, not just Secret and Match |
| Binary path /usr/bin/gitleaks exists in the upstream image | Dockerfile COPY --from | Build the image |
| Label org.audit.scanner.version set on the image and readable with docker image inspect | gitleaks Dockerfile (LABEL present, value 8.21.2; must equal GITLEAKS_VERSION in the adapter), audit-worker container.ts | Test getImageLabel against the built image |
| Output directory mode 0o777 inside a 0o700 job directory lets uid 65532 write; behaviour on Docker Desktop for Windows | audit-worker runner, D-2026-16 | Run on Windows and Linux; check output ownership and cleanup |
| Docker flags --pids-limit 256 --memory 1g --cpus 1 are enough for a large repository | container.ts, D-2026-16 | Scan the biggest fixture; watch for exit 137 |
| Gitleaks default rules find the fixtures' fake secrets, including a generic JWT secret | fixtures/*/ground-truth.json | Run the accuracy script; add a custom rule or allowlist if needed |
| SECRET_RULE_PREFIXES values (AKIA, ghp_, gho_, ghs_, xoxb, xoxp, sk_l) match the real gitleaks rule ids (aws-access-token, github-pat, github-oauth, github-app-token, slack-bot-token, slack-user-token, stripe-access-token) | packages/shared/src/mask.ts | Compare with the rule ids in the pinned gitleaks version's default config |
| SQL regex in the CHECK (`[A-Za-z0-9+/=_-]{20,}`) does not reject legitimate long titles or paths in descriptions | 0008_audit_findings.sql | Insert real rule titles; adjust if a valid finding is rejected |
| UNIQUE with NULLS NOT DISTINCT requires PostgreSQL 15 or newer | 0008_audit_findings.sql | Confirm the Postgres image version in infra/docker-compose.yml |
| Doc 03 Module 06, 05, 06, 07 and 09 section 4.4 match what was built | all Sprint 4 | Cross-check check ids, outcomes and endpoint shapes |

## Sprint 5 additions (Dependencies + SBOM with Trivy), 2026-12-01

Nothing installed or pulled. Read from workers/scanners/trivy/Dockerfile, workers/scanners/trivy/scan.sh, workers/scanners/package.json, workers/audit-worker/package.json and apps/api/package.json (all present). Not yet present when this was written: tests for the audit-worker dependencies runner (dependencies.test.ts, manifests.test.ts, sbom.test.ts) and the trivy sample/adapter may still be changing; re-read the package.json files after the first install. No new third-party package pins were found in Sprint 5 beyond the existing @aws-sdk/client-s3 (worker ^3.600.0 vs API exact 3.717.0; align on first install).

| Item | Where | Check |
|---|---|---|
| Trivy 0.58.1 image tag (aquasec/trivy), not pinned by digest; label value must equal TRIVY_VERSION in the adapter | workers/scanners/trivy/Dockerfile, src/adapter.ts | Pull, record the digest, add @sha256 to FROM; read the label with docker image inspect |
| Trivy flags --skip-db-update, --skip-java-db-update, --offline-scan, --list-all-pkgs, --format cyclonedx, --scanners vuln,license, --cache-dir (the scan.sh author marks them unverified; --skip-java-db-update may be rejected if renamed) | workers/scanners/trivy/scan.sh | Run `trivy fs --help` on first build; run a scan with --network none and confirm no network call is attempted |
| Alpine base provides /bin/sh and `cp -R`; USER 65532 can write /tmp/cache on a 512m tmpfs | Dockerfile, scan.sh, container.ts tmpfsSize | Build and run; watch for a full tmpfs (DB size unverified) |
| Trivy DB cache layout is <cache>/db/trivy.db and metadata.json when downloaded with `trivy image --download-db-only --cache-dir` | scripts/trivy-update-db.sh/.ps1, scan.sh, db-info.ts | Run the update script and list the cache directory |
| metadata.json field names UpdatedAt, DownloadedAt, Version, NextUpdate | workers/audit-worker/src/runners/dependencies/db-info.ts | Read a real metadata.json; a wrong name makes freshness 'unknown' |
| Trivy JSON: Results[].Type values (npm, yarn, pnpm, pip, pipenv, poetry, uv), Results[].Packages[] with Relationship field, Results[].Licenses[] with PkgName and Name, Vulnerabilities[] fields (VulnerabilityID, Severity, FixedVersion, CweIDs, CVSS) | workers/scanners/trivy/src/adapter.ts, samples/raw-output.json (hand-written, illustrative) | Compare the adapter with a real trivy.json; the sample is not real scanner output |
| Trivy reads requirements.txt as a lockfile only when versions are pinned; Pipfile.lock, poetry.lock, uv.lock support | manifests.ts, D-2026-18 | Scan a fixture per lockfile type; adjust the lockfile list |
| CycloneDX output has bomFormat 'CycloneDX' and fits under 50 MiB for large repositories | sbom.ts, D-2026-19 | Scan the biggest fixture; check size |
| Licence ids from Trivy are SPDX ids (not free text); classification table covers common ids | packages/shared/src/deps.ts, D-2026-20 | Inspect licences in a real report; add aliases |
| Freshness thresholds 3 and 7 days | packages/shared/src/deps.ts, D-2026-17 | Owner review; Trivy DB normally updates about daily (unverified) |
| Migration 0009 dedupe index (coalesce on package name and installed version) keeps ON CONFLICT DO NOTHING without a target working | apps/api/db/migrations/0009_dependencies.sql | Insert two packages hit by one CVE in one lockfile; both must be stored; run migrate twice |
| 15 MB body limit for the dependencies route needs a parser change in main.ts (written in DEPENDENCIES_NOTES.md) | apps/api/src/main.ts, apps/api/src/audits/internal/DEPENDENCIES_NOTES.md | Post a 10 MB body; confirm 5 MB findings limit still holds for the findings route |
| S3 PutObject from a file stream works against the local object store with S3_BUCKET_REPORTS | workers/audit-worker/src/runners/dependencies/sbom.ts | Upload and then download an SBOM through GET /v1/audits/:id/sbom |
| Doc 03 Module 05, 06, 07 and 09 section 4.4 match what was built | all Sprint 5 | Cross-check check ids, outcomes and endpoint shapes |

## Sprints 6-12 additions (one parallel wave), 2026-12-01

Nothing installed, pulled or run. Collected from the 32 notes in docs/integration/ (the note id is in the Where column). All rows are assumptions written without running anything.

### Database (migrations 0010 to 0014)

| Item | Where | Check |
|---|---|---|
| The same-transaction evidence check relies on `now()` being the transaction start time; the guard matches `created_at = now()` | 0010 (a2) | Run the lifecycle tests; insert evidence and update status in one transaction, then in two |
| Guard trigger and `canTransitionFinding` agree; `reopened -> acknowledged, accepted_risk, false_positive, verified_resolved` is ASSUMED legal in the tests | 0010, finding-lifecycle.ts, findings-lifecycle.test.ts (a1, a2, a5) | Compare the trigger with the shared table; fix `ASSUMED_LEGAL` if they differ |
| `audit_app` can UPDATE the listed `findings` columns and run `FOR UPDATE`; guard raises P0001 mapped to 409, while the tests expect 23514 for CHECK and 23503 for cross-tenant parents | 0010 (a2, a3, a5) | Run both the API specs and the isolation tests; align the error codes |
| `findings` has a `confidence` column (b3 assumed it did not and reads confidence through the occurrence) | 0010 (a2, b3) | Check the risk-distribution query still returns the same values |
| `findings` unique (project_id, fingerprint) and `finding_occurrences` unique (finding_id, audit_id) work with ON CONFLICT | 0010 (a3) | Promote the same audit twice |
| `check_results` and `score_summaries` are SELECT and INSERT only for `audit_app`; unique and primary keys as written; the outcome CHECK mentions the five literals | 0011 (b2, b5) | Run coverage-scores.test.ts |
| `reports` and `source_deletions` grants and triggers; `source_deletions` same-status UPDATE passes the guard; `org_policies` defaults are the literals 30 and 90 | 0012 (f2, f7) | Run reports-retention.test.ts |
| `uploads` keeps a broad table-level UPDATE from 0006 | 0012 (f2) | Narrow it in a later migration if the upload flow allows |
| Expired report rows cannot be deleted by `audit_app`; a migrator-owned path is not decided | 0012 (f2) | Owner decision |
| node-pg serialises a `Buffer[]` into `bytea[]` as hex for `auth_mfa_set_recovery` | MfaService (g1) | Run an enrolment against a real database; else send hex and decode in SQL |
| MFA SQL functions: consume_step concurrency, single-use recovery codes, no direct table access for `audit_app` | 0013 (g1) | Add a real-database test |
| `auth_get_session` is now VOLATILE and idle sessions return zero rows; `last_seen_at` updated at most once per minute | 0014 (g3) | Add a DB test; update db/README.md lines about it being read-only |
| `looksLikeToken` accepts a 43-character base64url string | session-idle.spec.ts, cookies.ts (g3) | Run the spec |

### Shared logic

| Item | Where | Check |
|---|---|---|
| The inline SHA-256 (round constants from `Math.pow`) gives correct digests in the browser-safe code | reports.ts, fingerprint.ts and tests (a1, f1) | Compare with the known test vectors first |
| `z.string().datetime({ offset: true })` exists in the repo's zod version | settings-api.ts (f1) | Run settings-api.test.ts |
| The input shape of `buildReportManifest` matches `ReportsService.buildManifest` (cast with `as unknown as`) | reports.ts, apps/api/src/reports (f3) | Typecheck and run reports.service.spec.ts |
| Score formula choices left open by Doc 09 (count cap 10, criticality-weighted mean, exclusion of all-not_applicable modules); 80 percent threshold; weights | scores.ts, D-2026-22 (b1) | Owner review; calibrate (docs/13 section 8) |
| CWE-to-OWASP mapping covers common CWEs only | standards.ts (a1) | Compare with real findings |

### API

| Item | Where | Check |
|---|---|---|
| Finish hooks run inside the finish transaction for normal, timeout and never-started audits | audit-internal.service.ts (a3, b3) | Finish an audit and read the findings and score rows |
| Workers write `scanner` and `scannerVersion` into `audit_modules.result_summary`; otherwise the verified event says `unknown` | promotion.service.ts (a3) | Read a real result_summary |
| Infra grouping: any other `.yml` is labelled Kubernetes | security-modules.mapper.ts (c4, c5) | Compare with real Trivy output |
| Compare lists: SQL for new, regressed and resolved was not run | audit-compare (e1) | Run on two audits of one project |
| Delete tokens (scope `delete`) are bound to one deletion; spec fetch moves queued to running; result completed only when no row is left without `object_deleted_at` | org-settings (f4) | Run deletion-internal.service.spec.ts and an end-to-end deletion once the worker exists |
| Report download needs the session cookie on a top-level navigation to the API origin (SameSite Lax or same-site) | reports controller, web (f3, f5) | Download a report in the browser |
| Login response is `{status:'ok'...}` or `{status:'mfa_required', challenge}`; the regenerate endpoint returns `{recoveryCodes}` | auth, web auth-api.ts (g1, g2) | Click through login and enrolment |
| Redis throttle fail-open choice and `enableOfflineQueue: false` fail fast | login-throttle.ts (g3) | Stop Redis and try logins |

### Scanners and worker

| Item | Where | Check |
|---|---|---|
| Trivy `config` subcommand flags, `--skip-check-update`, and the offline checks bundle; config mode needs no `/db-ro` and writes /out/trivy-config.json | scan.sh, trivy README, infra.ts (d1, d2) | Run `trivy config --help`; scan with `--network none`; confirm a missing bundle becomes an error |
| Trivy config JSON field names used by the adapter (the sample is hand-written) | config-adapter.ts (d1) | Compare with a real report |
| Semgrep JSON has an `errors` field and a rule count is not available (ruleCount stays null) | appsec.ts (c3) | Read a real semgrep.json |
| Report files written by the scanner containers are readable by the worker on Linux hosts (uid 65532) | appsec.ts, infra.ts (c3, d2) | Run on Linux |
| `appsec.ts` and `infra.ts` read `SCANNER_IMAGE_*` and `RULES_DIR` straight from `process.env` with the same defaults as config.ts | runners, config.ts (c3) | Set a non-default value and confirm both agree |
| The container runner's new `command` option keeps every hardening flag | sandbox/container.ts (d2) | Run container.test.ts and inspect the docker args |
| Deletion worker (`workers/audit-worker/src/jobs/delete-source.ts`, registered in `main.ts`) was written after INTEGRATION-LOG-worker.md and has never been run; the API side (`org-settings/deletion-internal.*`) and its spec/result shapes were matched by reading only | delete-source.ts, deletion-internal.service.ts | Queue a deletion against local rustfs; check spec status values, set-once `object_deleted_at`, and that a failed object delete retries |

### Semgrep rules

| Item | Where | Check |
|---|---|---|
| `semgrep --test` CLI form for semgrep 1.95.0 (`--test --config /rules /rules/tests`) and pairing of rule files and test files by base name across two directories | scripts/test-semgrep-rules.sh, CI job semgrep-rules (c1, c2, c6) | Run the script; adjust |
| Annotation convention `ruleid:` / `ok:` on the line before the target; test matched by the line where the finding starts | rules/semgrep/tests (c1) | Run semgrep --test |
| JSX attribute patterns, taint through destructuring, `focus-metavariable` in taint sinks, f-string patterns `f"...{$X}..."`, negative lookahead in `metavariable-regex`, `\x27` as a quote | rules/semgrep (c1, c2) | `semgrep --validate --config rules/semgrep` |
| `pattern-not-inside` as an allow-list guard heuristic; constant propagation treats `exec(CONST)` like a literal | js-ts rules (c1) | Rule tests and accuracy run |
| `paths.exclude` globs apply to the scan root as mounted at /scan | rules (c1) | Scan a fixture with test-named files |
| Rule ids appear as `rules.js-ts.<id>` check ids and the adapter title uses the last dot segment | semgrep adapter (c1) | Read a real report |
| The `tests/` folder of rules is not loaded as config and is excluded from scans | runners/appsec.ts, rules (c1, c2) | Scan a fixture and check no finding points into rules/semgrep/tests |
| Taint findings land on the sink line (for example vuln-flask-notes VF-004 is line 28, truth line 27); `audit-py-hardcoded-secret-key` also fires on config.py:4, a module 06 truth | accuracy harness (c2) | Add a line tolerance or drop module-01 matching for that rule |
| `js-jwt-hardcoded-secret` does not fire on vuln-express-shop (secret sits in `config.jwtSecret`) | rules (c1) | Accuracy run |

### Web

| Item | Where | Check |
|---|---|---|
| Chart palette matches the approved mockups and the dataviz validator (neither was found in the repo) | components/overview/palette.ts (b4) | Compare with the mockups artifact |
| `coverageHealth.partialPct` scale is ignored; `recentAudits[0]` is newest first; unknown outcomes display as "Not assessed" | b4 | Open Overview and Coverage on real data |
| Filter standard labels equal the shared OWASP labels; saved views key `audit.findings.savedViews.v1` | components/findings/filters.ts (a4) | Click through filters |
| Delete-source response may carry `status`; otherwise the UI shows "queued"; audit-log filters accept ISO datetimes | settings pages (f6) | Run against the API |
| No automated accessibility (axe) test exists | docs/phase1-acceptance.md row A10 (g5) | Add axe in the browser tests |
| Recovery code alphabet unknown; the web checks a lenient shape | MfaChallengeForm (g2) | Compare with the API |

### CI and dogfood

| Item | Where | Check |
|---|---|---|
| Docker-in-runner on GitHub-hosted ubuntu-latest works with absolute host paths; self-hosted or containerised runners unverified | dogfood.yml (g4) | Run the workflow by hand |
| ZIP of `git archive HEAD` stays under the ingest size limit; fixtures' fake secrets are found and masked | dogfood-audit.mjs (g4) | First run prints a rejection code if too big |
| The `semgrep-rules` change gate (git diff against the base commit) works for push, pull request and new branches | ci.yml | Open a pull request touching rules/ |
| CI migration check expects exactly 14 applied files (0001 to 0014) | ci.yml tenant-isolation job | Update the number when 0015 is added |
| `actions/upload-artifact@v4` is used by major tag; pin by SHA if repo policy requires | dogfood.yml (g4) | Owner policy |
| `docs/phase1-acceptance.md` rows B2, B3, B12 and C and the paths in docs/security-review-phase1.md sections 7, 10 and 11 match what exists | g5 | Re-read after the first run |

## Phase 2 additions (GitHub, quality, architecture, API and DB, suppressions, SARIF), 2026-12-01

Everything below was written and merged but, at the time of writing, never run against real services. Source: phase2/integration/*.md and phase2/INTEGRATION-PLAN.md sections 5 and 6.

### GitHub (migration 0016, API, clone worker)

| Item | Where | Check |
| --- | --- | --- |
| GitHub API details from memory: `/app/installations/{id}`, `/access_tokens` with `repository_ids` + `permissions`, `/installation/repositories`, commit/branch/ref endpoints, API version header 2022-11-28, 422 when a requested permission was not granted, implicit metadata:read on the clone token | apps/api/src/github (a3) | First run against a real test App |
| `x-access-token` Basic auth for installation tokens; fetch of a commit by SHA; `git checkout-index` with GIT_DIR + GIT_WORK_TREE on a bare repo; `git bundle create` from a shallow repo; branch names containing "/" | workers/github-clone, jobs/github-ingest.ts (a4) | Clone a real repo and a deep-history repo |
| `gitleaks git` flags and bare-repo path; image tags without digest pins | scanners/gitleaks/Dockerfile.git, scan-git.sh | Build and run on a repo with a deleted secret |
| ClamAV 2g memory for the clone step; the history bundle is NOT virus-scanned (ClamAV cannot read packfiles) | workers/github-clone | Watch memory on a big repo |
| Installation ownership is unproven (first link wins; installation_id unique per org only) | 0016, github.service | Decision D-2026-27 open item 1 (blocker for production) |
| Webhook payload cap 1 MB via express.raw (GitHub's own cap is higher); webhook signature and push/installation payload shapes; Setup URL callback | main.ts, webhook controller | Replay real deliveries |
| Clone container egress allow-list (github.com:443 only) cannot be enforced on Docker Desktop; the clone token is visible in `docker inspect` | workers/github-clone/README.md | Production network policy |
| `snapshots.upload_id` is NULL for GitHub snapshots: joins to uploads (ingest, reports, source deletion) tolerate NULL | ingest, reports, org-settings | Grep and run a GitHub-sourced deletion |
| `hist-*` rule ids tolerated by findings promotion (assumed fallback to scanner severity) | findings/promotion.service.ts | Run a history scan end to end |
| Audit action labels for github.* actions in the audit-log view | org-settings | Open the audit log |

### Quality (09), Architecture (10)

| Item | Where | Check |
| --- | --- | --- |
| Base tag `node:20.18.1-alpine3.20`, pinned dependency-cruiser 16.8.0, madge 8.0.0, TypeScript 5.6.3 and their CLI flags (`--config`, `--ts-config`, `--output-type json`, `--circular`, `--orphans`, `--extensions`, `--exclude`, `--no-spinner`); no package-lock.json yet | workers/scanners/quality (b2) | Build the image; commit a lockfile |
| dependency-cruiser default is "no cache" (a cache would write to the read-only /scan) | quality/scan.sh | Run with --read-only |
| Hostile `.madgerc` and `.dependency-cruiser.js` in a scanned repo are not loaded | quality/scan.sh | Fixture that writes a marker file |
| Import line numbers derived by metrics.mjs (dependency-cruiser does not report them); cycle entries as objects or strings across versions | metrics.mjs, quality-adapter.ts | Run on a real repo |
| Seam names: b3 expected `parseQualityMetrics`, b2 exports `parseQualityDocument`; the worker integrator mapped them in runners/quality/adapters.ts (docs/test-run/phase2-wire-worker.md) | runners/quality/adapters.ts | Type-check; confirm the mapping on a real scan |
| 0017 has no `truncated` column: worker truncation is not stored | architecture service | D-2026-28 open item |
| `mermaid` exact pin (11.12.3 chosen by the web integrator over the suggested 11.4.1; not yet installed) and options `maxTextSize`, `maxEdges`, `htmlLabels`; edge element ids `L_n1_n2_0` for click-an-edge | apps/web architecture components (b6) | Render in a real browser |
| The strict CSP (no unsafe-inline styles) with the Mermaid SVG sanitizer and `adoptedStyleSheets`; react-hooks and jsx-a11y lint on the diagram host div | apps/web middleware.ts | Browser console and lint |
| Tailwind shades 50/100/200/700/900 on the module tokens (integrations-lime, projects-teal, security-rose, performance-amber) | GitHub pages (a6) | Look at the pages |

### API (03) and database (04)

| Item | Where | Check |
| --- | --- | --- |
| Six api-routes rule files never run through `semgrep --test` (semgrep 1.95.0): decorator patterns, `metavariable-regex` lookahead, `import ... from $PKG`, `# ruleid: a, b`, annotation line shifts for decorators | rules/semgrep/api-routes, scripts/test-semgrep-rules.* (c1) | Run the script; adjust |
| `samples/api-routes-raw-output.json` is hand-written from the documented output shape; the adapter test list is derived from fixtures | workers/scanners/samples | Replace with a captured run |
| Accuracy of route discovery against `fixture-routes.json` never measured | tools/accuracy-harness | Add a scorer run |
| SQL, Django, Alembic and Prisma parsers only hand-traced; no tests for hostile-input performance or the `op.execute` uncertainty rule; Django implicit `id` labelled AutoField | runners/db (c3) | Run tests; add a timing fixture |
| Response envelopes of `/v1/security/api-inventory` and `/v1/security/database` as assumed by the web | lib/api-db-api.ts (c6) | Open the pages on real data |
| Modules 03 and 04 with zero results must be `not_assessed`, never `passed` | check-results.service.ts | Run an audit on a project with no routes |

### Suppressions, standards, snapshot diff, incremental, SARIF

| Item | Where | Check |
| --- | --- | --- |
| 365-day cap on rule-in-path suppressions, the OWASP API 2023 CWE map and `STANDARD_COVERAGE` are our own defaults, not standards | suppressions, standards-views | Specialist review (D-2026-30) |
| `audit_app` has UPDATE on `findings.accepted_until` in live 0010 grants | 0010, suppressions service | Isolation test |
| Baseline `DISTINCT ON` query, hook de-dupe, NUL stripping in architecture-api.ts (reviewer fixes, untested); BaselineDialog sends no `expectedCount` | suppressions, web | Run specs and the dialog |
| `incremental-base` endpoint not built, so module 01 is always a full scan; `targets.sh` assumes a shell in the semgrep image and `.semgrepignore` with file arguments; full vs targeted equivalence unrun | workers/scanners/semgrep/targets.sh, incremental/ (d5) | Equivalence spec on the fixtures |
| Manifest object (`<snapshotUuid>.files.json`) deleted by retention and source deletion together with the snapshot object | org-settings deletion and sweeper | Queue a deletion |
| `SARIF_SCHEMA_URL` (SchemaStore vs OASIS) | packages/shared/src/sarif.ts | Human check; upload to code scanning |
| zod 3 vs 4: code uses only calls valid in both | shared schemas | Type-check |
| `jest.spyOn(globalThis, 'fetch')` in specs needs Node 20 or newer | api specs | `.nvmrc` and runner |
| Line endings: `architecture-api.ts` is LF, the rest CRLF | packages/shared | Normalise |
| Live `matrix.test.ts` and `catalog.test.ts` still pass with 0016-0019 present; no isolation tests yet exist for 0017-0019 tables | tests/tenant-isolation | Run the suite; add tests |
| GitHub Action / CLI gate not built (EU Cyber Resilience Act question, docs/13 section 1 Q7) | docs/phase2/github-action-gate.md | Counsel |

## Phase 2 verification status (after the merge and test run, 2026-12-01)

Evidence: docs/test-run/phase2-*.md, PHASE2-SUMMARY.md. Fake GitHub server only; no real GitHub App, browser or Linux.

### VERIFIED
| Item | Result | Evidence |
| --- | --- | --- |
| Base tags node:20.18.1-alpine3.20, debian:bookworm-20241202-slim, alpine:3.20.3, gitleaks v8.21.2; dependency-cruiser 16.8.0, madge 8.0.0, typescript 5.6.3 | exist; images build | phase2-docker-scanners.md |
| depcruise, madge and `gitleaks git` flags; git 2.45.4 / 2.39.5 | exist | phase2-docker-scanners.md |
| Hostile `.madgerc` ignored; quality scanner runs read-only, network none | yes | phase2-docker-scanners.md |
| Seam names parseQualityDocument and parseArchitecture | all 5 real outputs parse, no mismatch | phase2-docker-scanners.md |
| api-routes rule files in `semgrep --test` | 40/40, all rules 61/61 after fixes | phase2-docker-scanners.md |
| Route discovery against fixture-routes.json | 0 missing, 0 extra on 6 fixtures | phase2-docker-scanners.md |
| clone.sh fetch by SHA, checkout-index on a bare repo, `git bundle create`; gitleaks git on a bare bundle | work offline against a local repo (token appears in no output) | phase2-docker-scanners.md |
| Git history scan finds a deleted secret with no secret text in output; junk bundle gives bundle_invalid | yes | phase2-docker-scanners.md |
| Installation ownership, first link wins, global unique index (0020) | enforced (23505 for a second org); proof of ownership still OPEN | phase2-db.md |
| Webhook signature, replay, no row on bad signature; clone-token scoping; no token or secret in API log | yes against the fake GitHub | phase2-e2e.md |
| Isolation tests for 0017-0020 tables | added (54), suite 955/955 | phase2-db.md |
| `mermaid` 11.12.3 installs and `next build` passes; CSP static check | yes; browser console OPEN | phase2-web.md |
| zod 3 vs 4 call compatibility, Node 20 fetch spy | tsc clean and all specs pass on Node 24 | phase2-api-core.md |
| Modules 03 and 04 with zero results give `not_applicable` or not assessed, never passed | seen for express (04) | phase2-e2e.md |
| `audit_app` UPDATE on findings.accepted_until | exists; suppression guard trigger tested | phase2-db.md |
| Reviewer fixes (baseline query, hook de-dupe, NUL stripping) | specs pass (806/806) | phase2-api-core.md |

### WRONG (and what it is now)
| Item | Now |
| --- | --- |
| api-routes patterns `import ... from $PKG` and `from flask import ...` | invalid, rules were dead; replaced |
| metavariable-regex auth patterns | semgrep anchors them at the start; now `(?i).*(...)` |
| Annotation lines for decorated functions | semgrep reports the first decorator line; tests updated |
| Phase 2 CI migration count and "0001-0020 exist" | 0020 does exist now (installation unique index) |
| scan-git.sh left /out/repo on error | now removed |
| workers/audit-worker db/text.ts, github-ingest REPO_RE (accepted `..`), changed-files readonly typing | fixed |
| suppression expire() status derived from app clock | now returns `expired` |
| scripts/build-scanner-images.sh on Git Bash | path conversion breaks it; use the .ps1 or MSYS_NO_PATHCONV=1 |
| Module 04 outcome `failed` for an info-only finding | generic findings-means-failed rule; debatable, owner call |

### OPEN
| Item | Blocker or next check |
| --- | --- |
| GitHub API shapes from memory (installations, access_tokens, repositories, commits, refs, 422 on missing permission, API version header) | real GitHub App and sandbox org |
| Real fetch by SHA and clone from github.com; egress allow-list; token visible in `docker inspect`; ClamAV memory on big repos | real network, production policy |
| Real webhook payload shapes and 1 MB cap; Setup URL callback | replay real deliveries |
| Installation ownership proof | build it (D-2026-27) |
| Mermaid in a real browser with the strict CSP; Mermaid options maxTextSize, maxEdges, htmlLabels; edge ids for click-an-edge | browser run |
| Incremental scans (endpoint, targets.sh in the image, equivalence) | wire and test |
| Deleting history bundle and manifest objects with source deletion and retention | implement (privacy-critical) |
| ProjectDto fields commitSha, branch, autoSync; BaselineDialog expectedCount | implement |
| Django, Alembic, Prisma parsers on real projects; hostile-input timing | real fixtures |
| API inventory accuracy via tools/accuracy-harness scorer and baseline; auth heuristic shows none_detected on safe fixtures | add scorer run, owner review |
| 0017 `truncated` column; SARIF schema URL; CWE map and 365-day cap are our own defaults | owner and specialist review |
| Quality image without package-lock.json; base images not pinned by digest | generate lockfile, pin |
| GitHub Action gate | EU Cyber Resilience Act legal answer |
| `github_webhook_purge` executable by any tenant session | decide whether to restrict |
| CI never ran on GitHub; CRLF versus LF in architecture-api.ts | push and run; normalise |

## Phase 3-7 merge (2026-12-02): unverified assumptions

Everything below was written by reading code and notes only. The merge-and-test stage (docs/test-run/phase37-*.md) shows what a run proved; a row stays OPEN until a report there says otherwise. Sources are the builder notes in docs/phase37/notes/ and phase37/INTEGRATION-PLAN.md.

### OPEN: never run against the real thing
| Item | Blocker or next check |
| --- | --- |
| Real LLM HTTP client (currently `not_wired`), vendor DPA and zero-data-retention terms, `zdrEligible` per vendor, gateway error class names, gateway cache bypass for measurement | owner, lawyer, a vendor sandbox account |
| Prompt delimiter seed derived from WORKER_TOKEN_SECRET; `web-tree-sitter` and grammar pins, wasm file names, node type names in `symbols.ts` | owner decision; first install |
| Injection-corpus `must_flag` cases checked by hand against the regexes | first run of the corpus tests |
| Semgrep validity of all Phase 3-7 rules (auth, errors, reliability, ai-security, test-audit, breadth/java, breadth/go), decorator and taint patterns, `metavariable-comparison` in `t2-auth-bcrypt-low-cost` | scripts/test-semgrep-rules.* |
| Findings ingest additive across two scanner batches for one module; module-id and scanner allow-lists for 02, 11, 19, 20, 12 and `audit-t2-static`; body-size limit of the module-result endpoint | API test against a real database |
| Sandbox: gVisor availability, seccomp completeness for pnpm and pytest, AppArmor parse, registry-proxy `sub_filter`, `--log-driver none` with attached stdout, no reaper for a run left `running` | a Linux host with gVisor; independent escape test (gate G4) |
| Fix-template rule ids (`sql-injection*`, `missing-security-headers*`, `*unpinned*`), snapshot paths relative to the project root, `ContextRef` shape in `patch-generator.service.ts` | match against real rules and snapshots |
| GitHub write: tree `sha: null` deletes, 422 on an existing ref, installation settings URL, token narrowing with `repository_ids`; `tar` dependency in apps/api | a test repo and App |
| Live runners: tool versions, real Lighthouse, ZAP baseline, axe and k6 outputs (fixtures are hand-written), `LIVE_PAGE_PATHS`, per-run egress rule to `pinnedIp:port`, ZAP rate options, DNS-rebinding trial | operator egress network; gate G5 |
| Live worker token is a placeholder (`LIVE_WORKER_TOKEN`); `live_kill_leases(NULL, ...)` callable by audit_app; missing owner-role check on `PUT live-results/audits/:id/target` | build the per-audit token; fix the role check |
| Advisory regex vocabularies (backup tools, analytics packages, PII field names); `audit_modules.result_summary.truncated` reaching hook 19 | review and a real audit |
| PDF: Helvetica width table from memory; first visual check of page 1 | open a generated PDF |
| SSO: `MfaService` signatures, `AuthModule` exports, `users.mfa_enabled` sync, IdPs that omit `email_verified`, in-memory limiters | a real IdP (Entra, Okta, Google) |
| Keys: KMS adapter does not exist; per-mode rotation discovery; DEK retirement; nil-UUID system actor accepted by every RLS policy | choose a vendor |
| Billing: Stripe API version, endpoint and field names; `FetchProviderHttpClient` with global `fetch` and `AbortSignal.timeout` on the pinned Node | Stripe test mode; `.nvmrc` |
| Notifications: email adapter sends nothing; address verification; webhook secret handling | email provider decision |
| Compliance: TSC criteria numbers in the catalogue are from memory; `USING (true)` on five global tables; staff identity is a token label | auditor; owner decision |
| `NULLS NOT DISTINCT` in 0022 needs Postgres 15 or newer; the `DO $$ ... FOREACH` RLS loop in 0029 must pass the RLS lint | migration run (Postgres 16 is used) |
| 0031 breaks seeds and `tests/rls` fixtures that insert `owner` members as audit_app; 0034 support tables have no cascade from organizations | tenant-isolation run |
| Hub-file edits keep Phase 1 and 2 behaviour (baselines in docs/test-run/PHASE2-SUMMARY.md) | full regression run |
| Staged web pages use guessed API paths until adapted (C8 to C11); `performance/page.tsx` collided with the live page (`.phase37` file kept); `/settings/security` replaced the live account-MFA page | owner and integrator decision; browser run |
| Web gaps with an API but no page: T2 module pages, Mode B run page, SSO login, `/login/mfa`, `/login/mfa-enrol`, customer support access, live run-scan button | unowned follow-up |
| Self-hosted model endpoints are saved but the gateway ignores them (C22); no email verification; no customer compliance API; no key rotate or destroy route; billing invoice download, cancel and tax routes; no SSO break-glass route | follow-up build |
| CI changes (jobs phase37-packages, ai-injection-corpus, per-folder semgrep suites, image builds) | CI has never run on GitHub |

## Phase 3-7 verification status (after the merge and test run, 2026-12-02)

Based on docs/test-run/phase37-*.md. The Docker and E2E parts ran nothing (engine down), so anything needing images, a real stack or a real provider stays OPEN.

### VERIFIED
| Item | Evidence |
| --- | --- |
| Migrations 0021-0034 apply on Postgres 16 from empty and re-apply as a no-op; `NULLS NOT DISTINCT` and the 0029 RLS loop work | phase37-database.md |
| 0031 and 0034 effects on tenant-isolation fixtures; RLS ENABLE+FORCE on every public table | tenant-isolation 1050/1050 |
| Injection-corpus `must_flag` cases against the regexes (backstop screen; hostile outputs rejected) | 102 api tests, 174 worker tests |
| `web-tree-sitter` 0.25.10 and `tree-sitter-wasms` 0.1.13 pins load and parse js, ts, tsx, python | phase37-workers.md |
| SQL of llm, ai, t2, remediation, live, advisory, sso, rbac, keys, billing and others prepares as audit_app | PREPARE runs, 0 failures |
| Readiness never ready with a failed or unassessed mandatory check; advisory never passes without evidence | property tests, DB CHECKs |
| Staged web pages build and typecheck; PUBLIC_PATHS and CSP unchanged; no inline styles | phase37-web.md |
| Hub-file wiring compiles (shared, workers, web) | per-area tsc |
| Missing owner-role check on PUT live-results target | fixed: owner role plus FEATURE_LIVE_SCAN_ENABLED (CONTRACT-CHANGES.md) |

### WRONG (and what it is now)
| Item | Now |
| --- | --- |
| Remediation, github-write and the Mode B gate answer 403 or 409 when off | 503 (codes unchanged); internal AI worker routes keep 409 |
| `remediation_current_user()` callable by audit_app by default | explicit GRANT in 0024 |
| audit_app has no access to `schema_migrations` by default | default privileges granted it; revoked in migrate.ts |
| `node:url` has `toASCII`; `vitest` usable in api | neither; removed |
| ContextRef shape in the worker prompt-assembler | `{kind, id, sha256}` per the shared schema |
| redactor `credential_value` safe on placeholders | it corrupted placeholders; lookbehind added |
| Readiness result independent of fact order | reason code was order dependent; fixed |
| IP literal hosts are refused by live-container | `10.0.0.1` was accepted; fixed |

### OPEN (not proven by any run)
Real LLM HTTP client and vendor DPA/ZDR terms; Semgrep validity of all new rule folders (needs Docker); sandbox (gVisor, seccomp, AppArmor, registry proxy, reaper) and gate G4; GitHub write against a real App; live tools and gate G5; PDF visual check; SSO against a real IdP; KMS adapter; Stripe API fields; email adapter; compliance catalogue numbers and `USING (true)` on global tables; per-table cross-tenant write tests for live, sandbox, llm, sso, billing, keys; Mode B and live runs; real-browser checks; web gaps (T2 pages, Mode B run page, SSO login, MFA enrol pages, support access, compliance); real-stack e2e; full Phase 1-2 regression after wiring; CI on GitHub including the new jobs.
