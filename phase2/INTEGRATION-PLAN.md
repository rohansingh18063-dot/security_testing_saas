# Phase 2 integration plan

Status: plan only. Nothing has been copied, installed or run. Everything staged under `phase2/` is untested (no tsc, lint, vitest, jest or SQL run).
`phase2/integration/*.md` are builder notes and are NOT copied into the live repo. Source of truth for exact snippets: the per-part note named in each step.

## 0. Gate

1. WAIT until workflow wf_2e6cd6ee-186 (first test run) has finished and `docs/test-run/SUMMARY.md` exists. At the time of writing it does NOT exist.
2. Re-read `docs/test-run/CONTRACT-CHANGES.md` and `SUMMARY.md`, then re-check section 4 below before copying anything.
3. `install`, `typecheck`, `lint`, `test`, migrations and docker builds run ONLY after the owner authorises.

## 1. Staged files and live targets (identity mapping: `phase2/<path>` -> `<path>`)

Exceptions: `integration/*` is not copied. `tests/tenant-isolation/README-phase2.md` is merged into the live README, not kept. `phase2/INTEGRATION-PLAN.md` is not copied.

### A. GitHub (a1-a7)
| Staged path (under phase2/) | Target |
|---|---|
| `packages/shared/src/github-api.ts`, `github-api.test.ts` | same |
| `packages/shared/src/ingest-rules.ts`, `secrets-history.ts`, `secrets-history.test.ts` | same |
| `apps/api/db/migrations/0016_github.sql`, `apps/api/db/README-0016.md` | same |
| `apps/api/src/github/*` (13 source files, 5 specs) | same |
| `apps/web/src/app/integrations/page.tsx` | same, REPLACES the live stub |
| `apps/web/src/app/projects/new/github/page.tsx` | same |
| `apps/web/src/components/github/*` (helpers, PermissionBadge, RepoPicker, BranchPicker, SyncPanel + test) | same |
| `apps/web/src/lib/github-api.ts` | same |
| `workers/github-clone/{Dockerfile,clone.sh,README.md}` | same |
| `workers/scanners/gitleaks/{Dockerfile.git,scan-git.sh,README-history.md}` | same |
| `workers/audit-worker/src/jobs/{github-ingest,github-tree}.ts` + tests | same |
| `workers/audit-worker/src/runners/secrets-history.ts` + test | same |
| `workers/ingest-sandbox/src/ingest-rules-parity.test.ts` | same |
| `tests/tenant-isolation/{github-matrix,github-catalog,github-cross-tenant}.test.ts`, `setup/github-seed.ts` | same |
| `tests/tenant-isolation/README-phase2.md` | merge into live `tests/tenant-isolation/README.md` |

### B. Architecture and quality (b1-b6)
| Staged path | Target |
|---|---|
| `packages/shared/src/architecture-api.ts` + test, `checks-phase2.ts` | same |
| `apps/api/db/migrations/0017_architecture_quality.sql` | same |
| `apps/api/src/architecture/*` (module, 2 controllers, 2 services, mapper, 3 specs) | same |
| `workers/scanners/quality/*` (Dockerfile, tools.package.json, scan.sh, metrics.mjs, assemble.mjs, depcruise.config.cjs, metrics.test.mjs, samples/) | same |
| `workers/scanners/src/{quality-adapter,architecture-parse}.ts` + tests | same |
| `workers/audit-worker/src/runners/{quality,architecture}.ts` + tests | same |
| `workers/audit-worker/src/runners/quality/*` (types, adapters, sanitize, shared-run + tests) | same |
| `workers/audit-worker/src/api-client.phase2.ts` | same (keep as a real file) |
| `apps/web/src/app/architecture/page.tsx` | same, REPLACES stub |
| `apps/web/src/app/quality/page.tsx` | same, new |
| `apps/web/src/components/architecture/*` (Explorer, MermaidDiagram, svg-sanitize, EdgeTable, EdgeDetail, AuditSource, CheckStatePanel, QualityReport, view helpers, download + tests) | same |
| `apps/web/src/lib/architecture-api.ts` | same |

### C. API inventory and DB schema (c1-c6)
| Staged path | Target |
|---|---|
| `packages/shared/src/api-inventory-api.ts`, `db-schema-api.ts` + tests, `checks-phase2-c.ts` | same |
| `apps/api/db/migrations/0018_api_inventory_db_schema.sql` | same |
| `apps/api/src/api-inventory/*` (module, 2 controllers, 2 services, mapper, 2 specs) | same |
| `rules/semgrep/api-routes/*` (6 rule files + README) | same |
| `rules/semgrep/tests/api-routes/*` (6 fixtures + `fixture-routes.json`) | same |
| `workers/scanners/src/api-routes-adapter.ts` + test, `workers/scanners/samples/api-routes-raw-output.json` | same |
| `workers/audit-worker/src/runners/{api-discovery,db-static}.ts` + tests | same |
| `workers/audit-worker/src/runners/db/*` (collect, schema, text, types, parsers/{sql,prisma,django,alembic} + tests) | same |
| `workers/audit-worker/src/api-client.phase2-c.ts` | same |
| `apps/web/src/app/security/{api,database}/page.tsx` | same, new |
| `apps/web/src/components/security/api-db/*` (CheckList, Chips, EndpointTable, EntityTable, ErDiagram, ModuleFindings, ProjectPicker, RelationsList, format + test) | same |
| `apps/web/src/lib/api-db-api.ts` | same |

### D. Suppressions, standards, snapshot diff, incremental (d1-d5)
| Staged path | Target |
|---|---|
| `packages/shared/src/{suppressions-api,standards-views,snapshot-diff,incremental}.ts` + tests | same |
| `apps/api/db/migrations/0019_suppressions_manifests.sql` | same |
| `apps/api/src/suppressions/*` (module, controller, service, baseline, hook, matcher, standards, snapshot-diff, manifest writer and module + specs) | same |
| `apps/web/src/app/findings/suppressions/page.tsx`, `apps/web/src/app/security/standards/page.tsx` | same, new |
| `apps/web/src/components/suppressions/*` (dialogs, table, badge, lists, helpers + test) | same |
| `apps/web/src/lib/suppressions-api.ts` | same |
| `workers/audit-worker/src/incremental/*` (changed-files, targeted-scan + 2 tests) | same |
| `workers/scanners/semgrep/{targets.sh,README-targeted.md}` | same |
| `docs/incremental-scans.md` | same |

Note: d3 overwrote d2's first versions of `suppressions-api.ts`, `standards-views.ts`, `snapshot-diff.ts` and their tests. Only d3's versions exist in the staged tree.

### F. SARIF (f1)
| Staged path | Target |
|---|---|
| `packages/shared/src/sarif.ts`, `sarif.test.ts` | same |
| `apps/api/src/sarif/*` (module, controller, service, spec) | same |
| `apps/web/src/components/audit/SarifDownloadButton.tsx` | same |
| `docs/github-action-gate.md` | same (scoping note, no Action built) |

Workstream E has no staged files.

## 2. Live-repo edits (hub files), in apply order

Do these after the copy step. Exact snippets are in the named notes.

**Shared package**
1. `packages/shared/src/index.ts`, add `.js` barrel lines for: `github-api`, `ingest-rules`, `secrets-history` (A); `architecture-api`, `checks-phase2` (B); `api-inventory-api`, `db-schema-api`, `checks-phase2-c` (C); `suppressions-api`, `standards-views`, `snapshot-diff`, `incremental` (D); `sarif` (F). Run tsc for name clashes (a1 and a4 did not check).
2. `packages/shared/src/checks.ts`, spread `...MODULE_CHECKS_PHASE2_B` and `...MODULE_CHECKS_PHASE2_C` into `MODULE_CHECKS` (type-only import back, so no runtime cycle).
3. `packages/shared/src/modules.ts`, `IMPLEMENTED_MODULES` add `'03','04','09','10'`. Do this LAST among code edits, only after runners (step 15) are registered.
4. `packages/shared/src/audit-api.ts` `RunSpecSchema`, add `historyObjectKey`, `historyTruncated` (a4 s5).
5. `ProjectDto` / `SnapshotDto` in `packages/shared/src/projects.ts`, extend with `commitSha`, `branch`, `autoSync` (a6, optional but needed for SyncPanel). Add `fingerprint` to `FindingDetailDto` only if "Hide this finding" is wanted (d4).

**API (`apps/api`)**
6. `src/worker-auth/worker-token.ts` (+ `worker-token.spec.ts`, `worker-scope.decorator.ts`), add scope `'github'` and `projectId` (a3 s6). Without this the API does not compile.
7. `src/queue/queue.service.ts`, add `githubIngestQueue` and `enqueueGithubIngest` (a3 s7; attempts 3).
8. `src/app.module.ts`, import and register, in this order: `GithubModule` (after `ProjectsModule`), `ArchitectureModule`, `ApiInventoryModule`, `SarifModule`, then `SuppressionsModule` (AFTER `FinishHooksModule` and `FindingsEngineModule`).
9. `src/main.ts`, before `app.useBodyParser('json', { limit: '1mb' })`:
   - `express.raw({ type: '*/*', limit: '1mb' })` on `/v1/webhooks/github`
   - `express.json({ limit: '10mb' })` on `/v1/internal/audits/:id/architecture` and `/quality`
   - `express.json({ limit: '20mb' })` on `/v1/internal/audits/:id/api-inventory` and `/db-schema`
   - the github internal routes use the default 1 MB limit unless the a3 note says otherwise
10. `src/config/env.schema.ts` and `.env.example`, add `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_STATE_SECRET`, `GITHUB_API_BASE` (all-or-none, secrets must differ from the other secrets). Worker side: `GITHUB_INGEST_ENABLED`, `GITHUB_HISTORY_*`, `GITHUB_CLONE_DOCKER_NETWORK`, `CLAMAV_DB_DIR`, `SCANNER_IMAGE_QUALITY`, optional `API_ROUTES_RULES_DIR` (a4 s2, b3 s4, c3 s4). Use ABSOLUTE paths (see section 4).
11. `src/ingest/ingest.service.ts` (+ its spec stub) and `ingest.module.ts`, inject `SnapshotManifestWriter`, call `record(...)` in `applyAccepted` after the `last_snapshot_id` UPDATE (d3). Same call in staged `github-internal.service.ts` `recordResult`; add `SnapshotManifestModule` to `github.module.ts` and update `github-internal.service.spec.ts`. This is a staged-file edit that is still undone.
12. `src/audits/internal/audit-internal.service.ts` `getRunSpec`, return `historyObjectKey`, `historyTruncated`. Create the missing `GET /v1/internal/audits/:id/incremental-base` endpoint only if incremental scans are wanted (otherwise module 01 stays full).
13. `src/security/security.mapper.ts`, `security.service.ts`, `overview/check-results.service.ts` (hist-* split, `deriveGitHistoryCheck`, modules 03 and 04 zero results -> `not_assessed` / `unsupported_framework`). Update the matching specs. Check `findings/promotion.service.ts` tolerates `hist-*` rule ids.
14. `src/org-settings/deletion-internal.service.ts`, also delete `history_object_key` and the `<snapshotUuid>.files.json` object; confirm `retention-sweeper.service.ts` and `source-retention-zero.hook.ts` use the same path (privacy-critical). Add display labels for the new audit actions in the org-settings audit-log view.
14b. `src/projects/projects.mappers.ts` for the DTO fields in step 5.

**Workers**
15. `workers/audit-worker/src/runners/index.ts`, `registry.set('03'|'04'|'09'|'10', ...)`.
16. `workers/audit-worker/src/api-client.ts`, `extends Phase2ApiMethods, Phase2CApiMethods` plus both `createPhase2*ApiMethods` spreads; add the two optional `RunSpecShape` fields. `runner.ts` `ModuleRunContext`: `historyObjectKey`, `historyTruncated`, optional `incremental`. `jobs/audit-run.ts` passes them.
17. `workers/audit-worker/src/config.ts` (optional, the staged files read env themselves) and `main.ts`: start `startGithubIngestWorker` when `GITHUB_INGEST_ENABLED === 'true'`, close it on shutdown (a4 s4).
18. `workers/scanners/src/index.ts`, export and register `qualityAdapter`, `parseQualityDocument`, `parseArchitecture`, `parseApiRoutes`, `apiRoutesAdapter` and the related constants/types (b2 s1, c1 s1).
19. `workers/scanners/semgrep/src/adapter.ts`, skip rule ids starting `api-route-` (REQUIRED, else module 01 gets noise) plus one test.
20. `workers/audit-worker/src/runners/secrets.ts`, call `runSecretsHistory` (a4 s5).
21. Incremental, only if enabled: `workers/scanners/semgrep/Dockerfile` ENTRYPOINT `targets.sh` plus version bump; `runners/appsec.ts` changes (d5 s3). Leave `INCREMENTAL_MODULES['01']` false if targets.sh behaviour is not confirmed.
22. `workers/ingest-sandbox/src/checks.ts`, optional: re-export the shared rules instead of the duplicated copies.

**Web (`apps/web`)**
23. `package.json`, add `mermaid` (exact pin, at least two weeks old; 11.4.1 suggested, unverified). Update `pnpm-lock.yaml` only when install is authorised.
24. `src/components/security/SecurityTabs.tsx`, `current` accepts `"api"|"database"`; API href `/security/api`; add Database tab (c6).
25. `Sidebar.tsx`, add Code quality -> `/quality`, Suppressions -> `/findings/suppressions`, Standards -> `/security/standards`. `ModuleTheme.ts`, `matchModule('/quality')` alias to the architecture theme (and `ModuleTheme.test.ts` if a new key is added).
26. `app/projects/new/page.tsx` (link to `/projects/new/github`); `app/projects/[id]/page.tsx` (`SyncPanel`, `SnapshotDiffSummary`); `app/audits/[id]/page.tsx` (`SarifDownloadButton`, `BaselineDialog` with ALL open findings); `/security` hub links.
27. New-audit wizard: offer modules 03, 04, 09, 10 once the runners are registered. Switch the standards, baseline, diff, SARIF and API/DB pages from local types to `@audit/shared` imports if desired.
28. CSP: `middleware.ts` blocks inline styles, and the Mermaid sanitizer relies on `adoptedStyleSheets`. Check in a real browser console after integration.

**Tests, CI, scripts, docs**
29. `tests/tenant-isolation/catalog.test.ts`, add `github_installations`, `github_repos` to the `expected` list; exempt `github_webhook_deliveries` from any "every table has an audit_app policy" test; optionally add rows to `matrix.test.ts`. Add new tables from 0017, 0018 and 0019 to the same guard list if one exists.
30. Migration runner and CI: confirm they pick up 0016-0019 (hardcoded lists were not checked).
31. `.github/workflows/ci.yml`, add docker build steps for `workers/github-clone`, `Dockerfile.git` and `workers/scanners/quality`; optional `sh -n` on `clone.sh` and `scan-git.sh`. `scripts/build-scanner-images.sh` and `.ps1`, add the same three images.
32. Docs: `docs/decisions/D-2026-15-git-history-for-zip.md` follow-up (option B), a decision record for the open items in section 5, `docs/HANDOFF.md`, `docs/phase1-acceptance.md` / a new `docs/phase2-status.md`. Reverse proxy: allow `/v1/webhooks/github`, keep blocking `/v1/internal/*`. Normalize line endings (`architecture-api.ts` is LF, the rest CRLF).

## 3. Order of operations

1. Wait for the first test run (section 0). Read `SUMMARY.md` and `CONTRACT-CHANGES.md`.
2. Branch (e.g. `phase2-integration`) and commit or stash the current untracked state first. Phase 1 files are uncommitted, so there is no safe baseline otherwise.
3. Copy staged files into place (section 1). Do not overwrite live files other than the two stubs named above (`integrations/page.tsx`, `architecture/page.tsx`). Diff each target before replacing.
4. Apply hub edits in section 2 order: shared barrel, checks, then API (token and queue first), main.ts, env, ingest hooks, workers, web, tests, CI. Leave `IMPLEMENTED_MODULES` until the runners are registered.
5. STOP. Ask the owner to authorise: `pnpm install`, then typecheck, lint, vitest/jest, migrations 0016-0019 on a throwaway DB, tenant-isolation tests, docker builds, the first real runs.
6. Fix the first-run issues listed in section 6, then update docs and `IMPLEMENTED_MODULES` per module that passes.

## 4. Conflicts to expect

- `docs/test-run/CONTRACT-CHANGES.md` entries that touch Phase 2 code:
  - Migrations: 0015 `retention_find_expired_sources()` exists, so 0016 must follow it. 0010 was edited in place (`GRANT EXECUTE ... finding_transition_allowed`). Phase 2 migrations were copied from the pre-fix 0009/0007 patterns; re-diff the triggers and GRANT style against the final live versions, including the `audit_child_check_parent` function from 0007.
  - Other test-run changes: `source-retention-zero` hook (order 30) and `SYSTEM_USER_ID` export in the deletion service (d3 relies on `SYSTEM_USER_ID` from `ingest.service` via c4, so re-verify its location); `RetentionSweeperService` constructor changed.
  - Summary shapes: `summary.total` and `bySeverity` are now exact COUNTs and the findings list is capped at 5000. This affects the c4/f1 assumptions about caps and `security-modules.mapper` helpers.
  - `ReportManifest.checksNotAssessed` was added and the generic module check is now mandatory, so `MODULE_CHECKS` entries marked mandatory change the report result.
  - `rules/semgrep/starter.yml` is now `rules: []` and the ids `hardcoded-jwt-secret` and `flask-debug-true` are gone. c1 adds rule dirs under `rules/semgrep/`, and the semgrep `--test` run must still pass with them.
  - `trivy/scan.sh` now needs ~2 GB free in /out. The new quality scanner and clone image are independent, but share the machine.
  - Ports and compose: compose project is `audit`, host ports are 55432/56379/59000/59001. Any new docs, CI snippets or tests with default ports must use these.
  - Relative `./.cache/...` env paths only work from the repo root, so use absolute paths for `INGEST_TMP_DIR`, `CLAMAV_DB_DIR`, `AUDIT_TMP_DIR`, `RULES_DIR` and `API_ROUTES_RULES_DIR`. The clone job mounts `CLAMAV_DB_DIR`.
  - clamav base tag was 1.4.1 and is now 1.4.7; `.dockerignore` added at the root.
- Phase 2 files that import names the test run may have renamed (re-grep after the run): `security-modules.mapper` (`ModuleSpec`, `deriveModuleCheck`, `NO_AUDIT_*`, `SEVERITY_COUNTS_SQL`, `cappedFindingsSql`), `ingest.service` (`SYSTEM_USER_ID`), `standards.ts` (`parseCweNumber`, `standardsForCwe`), `FindingsService.act`, `AuditFinishContext`, `appsec.ts` constants (`APPSEC_FINDINGS_BATCH`), `ModuleRunner`/`ModuleError`, `ProjectsModule`, `lib/api-client` and `auth-api` CSRF helpers.
- Shared barrel: the 13 new shared files must not clash with live names (`InventoryRelPathSchema`, `shortSha`, `permissionLabel`, `buildMermaid`-style names were only checked by reading).
- Two branch columns on `projects`: 0006 renamed `default_branch` to `main_branch`, and 0016 adds a new `default_branch`. Sync uses the new one.
- `snapshots.upload_id` becomes nullable (0016); anything joining snapshots to uploads must tolerate NULL.
- Two migrations that both edit `snapshots` or `projects`: only 0016 does. 0017-0019 are independent of each other; keep numbering consecutive, and renumber if the test run added a 0016+.
- Test-run output already sits in the working tree (`dist/`, `docs/test-run/*`, `docs/accuracy/*`, `fixtures/*`, `scripts/*`, `workers/clamav`). Do not commit `dist/`.

## 5. Risks and open decisions (from reviewers r1-r4)

Decisions needed from the owner:
1. **GitHub installation ownership is unproven.** A rival org that knows an `installation_id` and links it first can browse and ingest the victim's repos. Needs the OAuth-on-install step with `GET /user/installations`, and a GLOBAL unique index on `installation_id` (0016 enforces uniqueness per org only). Blocker for production. `github_webhook_find_org` returns every linked org, and the webhook loops over them.
2. **History "truncated" flag.** The API derives it from `history_commit_count >= 20000`, but `GITHUB_HISTORY_MAX_COMMITS` is configurable. Either store `history.truncated` or pin the cap at 20000.
3. **Worker truncation lost for B and C.** 0017 and 0018 have no `truncated` column, so a capped graph, inventory or schema can look complete. Add a nullable column, or accept the read-cap approximation.
4. **`BaselineDialog` does not send `expectedCount`.** Decide whether `expectedCount` becomes required and the web sends the preview total.
5. **Confirm `audit_app` has UPDATE on `findings.accepted_until`** in the live 0010 grants (needed for suppression expiry and reopen).
6. **Webhook:** no rate limit (low risk, HMAC before DB). A recorded delivery whose processing crashed looks like a duplicate on manual redelivery. Decide whether to record after processing.
7. **Tree rejection:** case-only collisions, Windows reserved names and `:` reject a whole repository. Needs a decision record before relaxing.
8. **Egress policy** for the clone container (github.com:443 only, block 169.254.169.254) is mandatory in production; Docker Desktop cannot enforce it. The clone token is visible in `docker inspect` (`Config.Env`). Restrict daemon access.
9. **History bundle** is not virus-scanned, and holds more secrets than the working tree. Deletion paths must include it (step 14).
10. **Incremental scans:** unbuilt base endpoint, so module 01 is always full; `targets.sh` assumptions (shell in image, `.semgrepignore` with file args) unverified. Keep `INCREMENTAL_MODULES['01']` off if the real-run check fails.
11. **Policy values that are our own defaults, not standards:** the 365-day cap on rule-in-path suppressions, the OWASP API 2023 CWE map (needs a specialist review), `STANDARD_COVERAGE`.
12. **`SARIF_SCHEMA_URL`** (SchemaStore vs OASIS URL) needs a human check.
13. **Two `projects` branch columns** (see section 4): keep both or fold them into one.

Technical risks:
- Compile break until steps 1, 6, 7 are applied: `@WorkerScope('github')`, `req.worker.projectId`, `enqueueGithubIngest` and the shared barrel. The webhook returns 500 until the main.ts raw-body line is applied.
- The staged `github.module.ts` does not yet wire `SnapshotManifestWriter`; GitHub snapshots get no manifest until step 11.
- Parsers (SQL, Django, Alembic) and `quality-adapter`/`architecture-parse` were only hand-traced; expect regex fixes on the first run. r2 hardened them but added no tests for: hostile-input performance, the `op.execute` uncertainty rule, ER diagram props.
- Fixes by reviewers are untested: `assertSafeApiBase` (needs a dotted DNS host outside `NODE_ENV=test`), integrations `CallbackNotice`, the baseline `DISTINCT ON`, the hook de-dupe, NUL-stripping in `architecture-api.ts`.
- The runners cast `ctx.api`, so they compile before the api-client merge, but fail at runtime without it.
- Modules 03 and 04: a completed run with zero results must be `not_assessed`, never `passed` (needs step 13 or Overview and the new pages disagree).
- Env-name guesses: b3 imports `qualityAdapter`, `parseQualityMetrics` and `parseArchitecture` from `@audit/scanners` through `adapters.ts`; b2 exports `parseQualityDocument`, not `parseQualityMetrics`. FIX in `adapters.ts` at merge.
- `mermaid` option names (`maxTextSize`, `maxEdges`, `htmlLabels`) and edge ids (`L_n1_n2_0`) are from memory.
- Tailwind shades (50/100/200/700/900 on the module tokens) were assumed in the GitHub pages.
- Test specs use `jest.spyOn(globalThis, 'fetch')`, so they need Node 20. `.nvmrc` should be checked.

## 6. NOT tested (everything below is unverified until the owner authorises runs)

- No staged file has been type-checked, linted, compiled or executed. All vitest and jest specs (~60 files) are unrun; the d5 equivalence spec and the a4 parity test have never run.
- Migrations 0016-0019: not applied to any database. RLS, FORCE, grants, triggers, SECURITY DEFINER functions (`github_webhook_seen`, `github_webhook_find_org`), CHECKs, `snapshots.upload_id` DROP NOT NULL, unique indexes: untested. The tenant-isolation tests for them have not run. The "NULLS NOT DISTINCT" indexes need PostgreSQL 15 or later.
- All GitHub behaviour against the real API: App JWT acceptance, installation tokens and permission maps, the 422 on ungranted permissions, `x-access-token` basic auth, fetch of a commit by SHA, `checkout-index` on a bare repo, `git bundle` from a shallow repo, branch names containing `/`, webhook signature and push/installation payloads, the Setup URL callback.
- Docker images never built: `github-clone`, `gitleaks Dockerfile.git`, `scanners/quality` (base tag `node:20.18.1-alpine3.20`, pinned dependency-cruiser 16.8.0, madge 8.0.0, TypeScript 5.6.3, CLI flags, no-cache default, hostile `.madgerc` and `.dependency-cruiser.js` check, no `package-lock.json` yet). `gitleaks git` flags, ClamAV 2g memory, the egress policy.
- Semgrep: the six api-routes rule files and their `ruleid`/`ok` annotations have never been run through `semgrep --test` (semgrep 1.95.0); decorator patterns, `metavariable-regex` lookahead, `import ... from $PKG`, and `# ruleid: a, b` are unknown. The accuracy harness against `fixture-routes.json` has not run. `samples/*.json` are hand-written.
- Incremental scan equivalence on the fixtures (full vs targeted); `targets.sh` in the pinned semgrep image; `.semgrepignore` with explicit file arguments.
- End-to-end runs of modules 03, 04, 09, 10 and the secrets-history check; the `hist-*` finding flow; the overview derivation changes.
- Web: no page has been rendered, type-checked or accessibility-checked. Mermaid rendering and the SVG sanitizer under the live CSP, click-an-edge, export SVG and Mermaid, the GitHub install flow, and the 44px targets are all unverified.
- Not built: the `incremental-base` endpoint, per-IP webhook rate limits, OAuth-on-install, a user-visible sync failure list, the GitHub Action/CLI (pending the EU CRA question, docs/13 section 1 Q7), the "Hide this finding" action, a `security-severity` SARIF property.
- Not verified: line-ending consistency, zod version compatibility (the code uses only calls in both zod 3 and 4), that the live `matrix.test.ts` / `catalog.test.ts` still pass with 0016-0019 present.
