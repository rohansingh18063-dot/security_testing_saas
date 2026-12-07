# Sprint 5 status

Date: 2026-12-01. Scope: docs/14-phase1-solo-build-plan.md, Sprint 5 (Dependencies + SBOM, module 05, with Trivy).

**Honest summary: Sprint 5 code, SQL and tests are written. Nothing has been run.** No install, no build, no typecheck, no migration, no test, no container. Every "built" below means "files exist", not "works". The owner asked for build only. Parts were written in parallel by different agents against shared contracts, so expect interface mismatches on the first run. The file lists below follow those contracts; confirm each path exists when you start testing.

Done when (docs/14): "Dependencies page live with real data."

Honesty rules for this sprint: (1) Trivy takes exact versions only from lockfiles; an ecosystem with a manifest but no lockfile is not assessed (reason 'no_lockfile') and the module outcome becomes 'not_assessed' even if other ecosystems were assessed (D-2026-18); (2) "no known vulnerabilities" always means "in the assessed packages, with the database of <date>"; the database date and age are always shown, and a missing database is an error (D-2026-17); (3) scan containers have no network and a read-only workspace; the SBOM is stored under a server-recomputed key and downloaded through an authenticated endpoint (D-2026-19); (4) licence information is a summary, not legal advice (D-2026-20). The product never says "secure" or "up to date".

IMPLEMENTED_MODULES is now ['06', '05'].

## Done-when item A: Trivy scan runs offline and produces findings, inventory and an SBOM

| # | Check | Built (files) | Verified by running? |
|---|---|---|---|
| A1 | Trivy image: wrapper scan.sh copies /db-ro to a writable /tmp/cache, runs `trivy fs` twice (JSON with vuln+license+all packages, then CycloneDX), exit code 0, no network, non-root, labels name and version | workers/scanners/trivy/Dockerfile, scan.sh, README.md | No |
| A2 | Adapter: vulnerabilities become findings with a `package` field; parseInventory, parseLicenses, ecosystemsFromResults; never throws on malformed input | workers/scanners/trivy/src/adapter.ts, adapter.test.ts, samples/raw-output.json, workers/scanners/src/index.ts | No |
| A3 | Container runner accepts a tmpfs size option (512m for Trivy), hardening flags unchanged | workers/audit-worker/src/sandbox/container.ts, container.test.ts | No |
| A4 | Manifest/lockfile discovery per ecosystem (npm, pypi) with walk limits, no symlinks, skips node_modules and .git | workers/audit-worker/src/runners/dependencies/manifests.ts, manifests.test.ts | No |
| A5 | DB info reader for <TRIVY_CACHE_DIR>/db/metadata.json (64 KiB cap, defensive parse) | workers/audit-worker/src/runners/dependencies/db-info.ts | No |
| A6 | Dependencies runner (module '05') registered; flow: manifests, DB check, container, parse, post dependencies, post findings (chunks of 2000), upload SBOM, register artifact | workers/audit-worker/src/runners/dependencies.ts, runners/index.ts, dependencies.test.ts, config.ts, api-client.ts | No |
| A7 | Outcomes: no manifest = not_applicable (stack_not_applicable); DB missing = tool error 'vuln_db_missing'; manifest without lockfile = not_assessed 'no_lockfile' (findings for assessed ecosystems still posted); all assessed = completed | dependencies.ts, dependencies.test.ts | No |
| A8 | DB update step writes the cache where the runner reads it (`trivy image --download-db-only --cache-dir /cache` gives <cache>/db/; layout unverified) | scripts/trivy-update-db.sh, .ps1 | No |
| A9 | Accuracy script for module 05 against fixtures | scripts/accuracy-deps.sh, .ps1, fixtures (hand-written lockfiles) | No |

## Done-when item B: shared logic, storage and ingest

| # | Check | Built (files) | Verified by running? |
|---|---|---|---|
| B1 | Pure helpers: dbFreshness (3/7 days), compareVersions (npm semver-lite, PEP 440-lite), bumpKind, buildUpgradePlan, classifyLicense, summarizeLicenses; table-driven tests | packages/shared/src/deps.ts, deps.test.ts | No |
| B2 | Zod schemas and DTOs: DependencyIngestRequestSchema, ArtifactRegisterRequestSchema, Dependencies DTOs; NormalizedFinding `package` field (module 05 only); reason codes no_lockfile, vuln_db_missing, vuln_db_stale; IMPLEMENTED_MODULES updated and tests fixed | packages/shared/src/deps-api.ts, deps-api.test.ts, finding.ts, schemas.ts, findings-api.ts, outcome.ts, modules.ts, index.ts | No |
| B3 | Migration 0009: package columns on audit_findings, new dedupe index with package name and version, tables audit_dependencies, audit_artifacts, audit_dependency_scans (RLS enabled and forced, append-only, parent-check trigger); module '06' mask CHECK untouched | apps/api/db/migrations/0009_dependencies.sql, apps/api/db/README.md | No |
| B4 | Internal endpoints: POST /v1/internal/audits/:id/dependencies (token audit id, module running, 15 MB, chunks of 500, one transaction) and POST .../artifacts (key recomputed, 400 'bad_object_key') | apps/api/src/audits/internal, apps/api/src/storage/artifact-keys.ts, DEPENDENCIES_NOTES.md | No |
| B5 | Findings insert includes the package columns; module '05' never goes through mask rules | apps/api/src/audits/internal/findings-internal.service.ts and its spec | No |
| B6 | main.ts: 15 MB body parser for the dependencies route, registered after the 5 MB findings parser and before the global 1 MB parser (applied) | apps/api/src/main.ts | No |
| B7 | Tenant isolation covers the three new tables | tests/tenant-isolation (confirm updated) | No |

## Done-when item C: Dependencies page live with real data

| # | Check | Built (files) | Verified by running? |
|---|---|---|---|
| C1 | GET /v1/security/dependencies?projectId= returns per-project checks (dependency_inventory, known_vulnerabilities, licenses, lockfiles), ecosystems, inventory, vulnerabilities (cap 500, total separate), upgrade plan, licence summary, SBOM availability, DB freshness | apps/api/src/security (deps controller/service), security.module.ts | No |
| C2 | GET /v1/audits/:id/dependencies?limit=&offset=&q= (limit max 200, LIKE-escaped bound parameter, 404 if not visible) | apps/api/src/security | No |
| C3 | GET /v1/audits/:id/sbom streams from the 'reports' bucket; key from audit_artifacts only; headers application/vnd.cyclonedx+json, attachment, no-store, nosniff | apps/api/src/security, StorageService | No |
| C4 | Stale or unknown DB annotates the vulnerabilities check with 'vuln_db_stale' without changing its outcome | apps/api/src/security, deps.service.spec.ts | No |
| C5 | Dependencies page with DB freshness banner, ecosystem coverage, inventory, vulnerabilities, upgrade plan, licence summary (with "not legal advice"), SBOM download; rose theme; no mock data | apps/web/src/app/security/dependencies/page.tsx, apps/web/src/components/security/deps, apps/web/src/lib/security-api.ts | No |
| C6 | Security hub: Dependencies card is live with a real summary; tab strip links /security/dependencies | apps/web/src/app/security/page.tsx and the shared tab-strip component | No |
| C7 | Decision records | docs/decisions/D-2026-17-offline-vuln-db.md, D-2026-18-lockfile-requirement.md, D-2026-19-sbom-and-artifacts.md, D-2026-20-license-classification.md | Not applicable (documents); not reviewed by the owner |

## Suggested first-run order (when testing is allowed)

Run in order; stop at the first failure.

1. `pnpm install` (new imports in the worker and shared packages; commit the lockfile).
2. `pnpm -r build`. Fix type errors from parallel authoring first (shared exports of deps.js and deps-api.js, the `package` field, runner registry, adapter imports).
3. Build scanner images: scripts/build-scanner-images (.sh or .ps1), which builds `audit-scanner-trivy:local` from workers/scanners/trivy. Confirm `trivy fs --help` accepts every flag in scan.sh and that the label org.audit.scanner.version is set.
4. Download the vulnerability DB: scripts/trivy-update-db (.sh or .ps1). Confirm <TRIVY_CACHE_DIR>/db/trivy.db and metadata.json exist and check the real field names in metadata.json.
5. Set environment (SCANNER_IMAGE_TRIVY, TRIVY_CACHE_DIR, S3_BUCKET_REPORTS and the rest from sprint-3/4 status). Neither the API nor the worker loads .env itself.
6. `docker compose -f infra/docker-compose.yml --env-file .env up -d`, then `pnpm --filter @audit/api migrate` twice (0009 must apply once and nothing on the second run).
7. (Done in the build: the main.ts 15 MB parser for the dependencies route is in place; confirm it sits before the global 1 MB parser.)
8. `pnpm typecheck` and `pnpm test`, including the tenant-isolation tests.
9. Start the API, the ingest worker, the audit worker and the web app.
10. In the browser: sign up, create a project, upload the vuln-express-shop ZIP from fixtures/ (check the exact file name there).
11. Run a new audit with Dependencies selected (and Secrets). Expect module 05 to finish and the audit to be completed_partial (other modules are not built).
12. Open Security -> Dependencies: check the DB date and age, ecosystem coverage, vulnerabilities, upgrade plan, licence summary, and download the SBOM (open it and check bomFormat is CycloneDX).
13. Run scripts/accuracy-deps.sh or .ps1 and compare with the fixtures' ground truth.
14. Negative tests: delete <TRIVY_CACHE_DIR>/db and run an audit (expect the tool error "Vulnerability database not downloaded"); upload a project with package.json but no lockfile (expect not_assessed 'no_lockfile'); a project with no manifest (expect not_applicable); post an artifact with a wrong objectKey (expect 400 'bad_object_key'); request /v1/audits/:id/sbom for another tenant's audit (expect 404).

## Known gaps and risks

- No test run yet. Expect typos, wrong imports and SQL errors on first run.
- No lockfile generation (D-2026-18). Projects without lockfiles are reported as not assessed.
- Transitive dependencies appear only if the lockfile lists them.
- Fixtures use minimal hand-written lockfiles; real lockfile variety is untested.
- Trivy flag spellings (--skip-java-db-update, --offline-scan, --list-all-pkgs, cyclonedx) and the JSON output shape are unverified; the sample raw output is illustrative.
- Licence data depends on the lockfile ecosystem and may be empty or free text (D-2026-20).
- No EPSS, KEV or reachability until the Sprint 6 severity engine; severity comes straight from Trivy.
- Findings are not deduplicated across audits; each audit stores its own rows.
- SBOM is CycloneDX only; no SPDX.
- The DB is copied for every scan; this costs time and disk, and 512m tmpfs may be too small.
- The DB must be refreshed by someone running scripts/trivy-update-db; nothing schedules it yet.
- An SBOM object uploaded before a failed registration stays orphaned in the bucket; no cleanup job.
- The shared validator may be looser than the database check on long titles (carried from Sprint 4).
- Carried from earlier sprints: scanner image digests are unpinned; the audit worker needs the Docker socket (root-equivalent); /v1/internal/* needs a network rule at deploy time.
- Decisions D-2026-17, 18, 19 and 20 are proposals; the owner has not confirmed them (D-2026-14, 15 and 16 are also still waiting).
