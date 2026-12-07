# Integration note: 5b-live-runners (Phase 5, live runners: Lighthouse, ZAP baseline, Playwright+axe, k6)

Everything is under `phase37/`. Build only; nothing was run. **Disabled by default** (`FEATURE_LIVE_SCAN_ENABLED=false`): runners return `not_assessed` (`feature_disabled`) before any API call or container start; API ingest answers 403; reads return an empty list with `featureEnabled:false`.

## Files to copy (same relative path without `phase37/`)
- `workers/live-runner/**` (new package `@audit/live-runner`: parsers, load planner, 4 container recipes, fixtures)
- `workers/audit-worker/src/runners/live/**` (host-side runners, docker runner, API client, specs, tests)
- `apps/api/src/live-results/**`, `apps/api/db/migrations/0028_live_results.sql`
- `packages/shared/src/live-results.ts`, `packages/shared/src/checks-5b.ts`

## Shared barrel (`packages/shared/src/index.ts`)
`export * from './live-results.js'; export * from './checks-5b.js';` (5a adds `./live-targets.js`; `live-results.ts` imports `LIVE_HARD_CAPS`, `LIVE_HEARTBEAT_SECONDS`, `LiveRunKind`, `LiveCaps` and the `LiveResultIngest` flow uses `LiveAuthorizeResponse` etc. from it, so order does not matter but both must be exported). Check name clashes: `LiveTool`, `LiveMetric`, `LiveMeasurement`, `LiveEstimate`, `LivePage`, `LiveLoadResult`, `LiveEnvironment`, `CRAWL_LIMITS`, `LOAD_LIMITS`, `LIVE_TOOLS`, `LIVE_TOOL_INFO`, `LIVE_TOOL_CHECK`, `deriveLiveCheckOutcome`, `MODULE_CHECKS_5B`. 5c's web types duplicate a different `LiveResultsResponse`; see open question 1.

## MODULE_CHECKS / IMPLEMENTED_MODULES
- `checks.ts`: merge `MODULE_CHECKS_5B` into `MODULE_CHECKS`: keys `'07'` (`runtime_lighthouse`, `runtime_zap_baseline`), `'08'` (`load_k6`), `'15'` (`frontend_axe_live`). **Module 15 may already have static checks from 3d: concatenate the arrays, do not overwrite.** All live checks are non-mandatory (opt-in tier); they always get an outcome row (`not_assessed` with reason when nothing ran).
- `IMPLEMENTED_MODULES` (and `needsLiveTarget` stays as is): add `'07'`, `'08'`; `'15'` only if 3d has not already (it is already implemented statically then).
- Module `16` has no live runner; the Lighthouse SEO score is stored under module 07 measurements.
- **Finish hook (hub, finish-hooks check-results order 20):** per-check outcomes for these modules are in the module result `summary.checks` (`{ [checkId]: { outcome, reasonCode? } }`). The hook that writes `check_results` must read it for modules 07/08/15 (a check absent from it stays `not_assessed`). `deriveLiveCheckOutcome` (shared) is the single rule: nothing ran -> `not_assessed`; tool crashed -> `error`; issues -> `failed`; data and no issues -> `passed` (UI wording: "no issues found in what was tested"); stopped/aborted early with no issues -> `not_assessed`; modelled-only numbers -> `not_assessed`.

## Nest / API
- `app.module.ts`: import `LiveResultsModule` from `./live-results/live-results.module` (imports `DbModule`, `AuthModule`, 5a `LiveTargetsModule`; needs 5a's exports `KillSwitchService`, `LiveTargetsRepo`, and its exported `G5_ACK_TEXT_SHA256`/`effectiveTargetStatus` from `live-guard.service.ts`).
- Routes (global `/v1`): session `GET live-results/audits/:auditId`, `PUT live-results/audits/:auditId/target` (CSRF global; **add the owner/admin role guard**, marked TODO in the controller); worker (scope `live`, `@SkipCsrf`) `GET internal/live-results/audits/:auditId/plan`, `POST internal/live-results`. Block `/v1/internal/*` at the proxy. First segment `live-results` does not collide with 5a's `live` / `live-targets` / `internal/live`.
- `main.ts`: nothing (bodies are small, 1 MB cap checked in the controller; global parser default is enough).
- **Contract name deviation:** 5a staged `LiveGuardService` (authorize/heartbeat/finish; authorize creates a lease) and **no `LiveTargetGuard`**. 5b ships `live-results/live-target-guard.ts`: abstract `LiveTargetGuard.assertAllowed(targetId, action, { orgId, client })` plus `LiveTargetGuardImpl` built from 5a's exports (flag, global/org kill, opt-in, current G5 ack, verified and unexpired target, well-known-file proof for `load`/`zap_baseline`). The org and open tenant tx are passed explicitly (third argument). If 5a adds a real `LiveTargetGuard`, change the one provider line in `live-results.module.ts`.
- Worker token: 5a adds scope `'live'` and the token is **org-bound only** (no audit id). 5b therefore binds results to a **lease** (must be an org lease whose `audit_id`, `target_id` and run kind match the body) and re-runs the guard. **Requirement on 5a `authorize`: the lease must be created with `audit_id` = the request's `auditId`** (the runners always send it); a lease without it makes every result a 403.
- Ingest behaviour (all in `LiveResultsService.ingest`): flag off -> 403; schema strict; lease checks; guard refusal or killed/expired lease -> stored as a **data-less `killed` row** (no partial numbers kept); load numbers above the lease caps -> 400 (not clamped); idempotent on `(lease_id, tool)`.

## Migration
`0028_live_results.sql`: `live_audit_targets`, `live_run_results`, `live_measurements` (basis fixed `measured`), `live_estimates` (basis fixed `estimate`, separate table on purpose), `live_pages`, `live_load_results`. RLS ENABLE+FORCE with USING+WITH CHECK, `audit_app` gets SELECT+INSERT only (append-only), `migrator_all`, parent-visibility triggers. Requires 0007 and 0027. Add the six tables to any RLS-coverage test list. Stored: paths (no query strings), status codes, numbers, environment text. Never: page bodies, headers, cookies, ZAP `evidence`/`attack`/`param`, axe `html`/selectors.

## Worker (audit-worker)
- `runners/index.ts`: `import { createLiveRunners } from './live/index.js'; for (const [id, r] of createLiveRunners()) registry.set(id, r);` **Collision:** module `15` is also registered by 3d (static). Compose them (static first, then live; combine summaries and `checks`) or register the live runner under a wrapper; 5b did not guess 3d's runner shape. Modules `07` and `08` are 5b's alone.
- `workers/audit-worker/package.json`: add dependency `"@audit/live-runner": "workspace:*"`. `pnpm-workspace.yaml` already globs `workers/*`.
- The 5b `live-scan` queue named in the brief is **not used**: live runs execute as ordinary audit module runners (job per audit module), so no new queue and no `live-scan` worker. Queue registration is therefore: none. (If the owner wants runs outside audits, a queue can wrap `createLiveRunners()` later.)
- **Live token:** `LIVE_WORKER_TOKEN` env is the placeholder source of the `live`-scope token (org-bound). Proper design (open question 2): the API mints a short-lived `live` token per audit job and the worker receives it with the run spec. Until then the runners report `not_assessed` / `live_token_missing` when it is unset.
- Which target: `live_audit_targets` (one per audit), set via `PUT live-results/audits/:auditId/target`. No target -> `not_assessed` / `no_live_target`. The audit-plan creation UI/API (hub) should call it when the user picks a live target.
- Pages tested: `LIVE_PAGE_PATHS` (default `/`, max 5, paths only).

## Env vars (`env.schema.ts` / `.env.example`; worker-only values are read lazily, not by the API schema)
| Name | Rule | Fake example | Default |
|---|---|---|---|
| `FEATURE_LIVE_SCAN_ENABLED` | exactly `true` enables (5a) | `false` | `false` |
| `LIVE_EGRESS_NETWORK` | worker; docker network name; `host`/`none`/`bridge` refused | `audit-live-egress` | unset -> `not_assessed` (`live_network_missing`) |
| `LIVE_WORKER_TOKEN` | worker; `live`-scope token | `fake-live-token-not-real` | unset -> `not_assessed` |
| `LIVE_IMAGE_LIGHTHOUSE` / `_ZAP` / `_AXE` / `_K6` | worker; image refs | `audit-live-k6:local` | `audit-live-<tool>:local` |
| `LIVE_ZAP_USER` | worker; `uid:gid`, root refused | `1000:1000` | `1000:1000` |
| `LIVE_TMP_DIR` | worker; output scratch dir | `./.cache/live` | OS tmp |
| `LIVE_PAGE_PATHS` | worker; comma list of absolute paths | `/,/pricing` | `/` |
Reuses `DOCKER_BIN`, `API_INTERNAL_URL`. Add all to `.env.example` commented out.

## npm deps
- `@audit/live-runner`: workspace package (devDeps `vitest`, `typescript`, `@types/node` as in `@audit/scanners`). No new runtime dependency in apps.
- Container-only (inside the image, not the workspace): `playwright` 1.49.0 and `@axe-core/playwright` 4.10.0 (`workers/live-runner/playwright-axe/package.json`; **TODO(pin on first install)**: placeholders, pin exact versions and commit a lockfile), `lighthouse` 12.0.0 (**TODO(pin on first install)**), k6 0.55.0 image tag (**TODO(pin on first pull)**), ZAP `:stable` (**TODO(pin on first pull)**, use a version tag + digest).

## Dockerfile build steps (run from repo root; names are the defaults above)
1. `docker build -t audit-live-lighthouse:local workers/live-runner/lighthouse`
2. `docker build -t audit-live-zap:local workers/live-runner/zap`
3. `docker build -t audit-live-axe:local workers/live-runner/playwright-axe`
4. `docker build -t audit-live-k6:local workers/live-runner/k6`
Each needs network at BUILD time only (apt/npm/base image). Add them to `scripts/build-scanner-images.*` (hub). Replace every tag with an `@sha256` digest once pulled. After build, confirm: Debian `chromium` is accepted by the pinned Lighthouse; the `pwuser` name and uid of the Playwright base image; ZAP image uid and writable paths (`/zap/wrk`, `/home/zap`); k6 image uid. Each is a TODO in its Dockerfile. Tool flag names in `lighthouse/entrypoint.sh`, `zap/entrypoint.sh`, `k6/script.js` and the report field names in the four parsers are written from the documented shapes and **not verified against real output**; the fixtures are hand-written, not captured. First real run must compare and adjust.

## Egress network (operator task, must exist before enabling the flag)
Live containers are the only audit containers with network access. Create a dedicated docker bridge (for example `docker network create audit-live-egress`) and add host firewall rules (DOCKER-USER chain or the host's equivalent) so that traffic from that bridge **cannot reach**: loopback, RFC1918, CGNAT 100.64/10, link-local incl. `169.254.169.254` (cloud metadata), IPv6 ULA/link-local, the compose network of the platform (api, postgres, redis, rustfs), and the Docker host itself. Ideal and not built here: a per-run rule allowing only `pinnedIp:port`. The layers actually in code: guard pins one IP; container gets `--add-host host:pinnedIp`; Chromium `--host-resolver-rules` (MAP host ip, MAP * ~NOTFOUND) and `page.route` allow only the target origin; k6 `redirects: 0`; read-only root, `--cap-drop ALL`, `no-new-privileges`, non-root, pids/memory/cpu limits, `noexec` tmpfs, no secret or workspace mounted. Honest gap: ZAP baseline and the egress firewall are the only things bounding ZAP's own requests (no per-request cap inside ZAP); the runner reports a conservative time-based request count to the lease. Chromium runs with `--no-sandbox` inside the container (user namespaces are blocked by `cap-drop ALL`); a custom seccomp profile is a security-review TODO.

## Gate / flag behaviour
- `FEATURE_LIVE_SCAN_ENABLED=false`: nothing starts, nothing posted (tested in `live-session.test.ts`, flag values `undefined/'false'/'TRUE'/'1'/'yes'/''`).
- Flag on, but any of: no target, no token/network/image, guard refusal (`org_not_opted_in`, `g5_not_acknowledged`, `target_not_verified`, kill switches, caps, cooldown...) -> `not_assessed` with a fixed reason (`live_refused_<reason>`), no container, no lease consumed (except the guard's own `run_refused` audit row).
- Running: heartbeat every 5 s (`LIVE_HEARTBEAT_SECONDS`) = kill-switch poll; `stop:true`, or 3 failed heartbeats, `docker kill`s the named container; partial data is discarded (status `killed`, no findings, never `passed`); the lease is always closed with `finish` (also on crash and on cancel).
- k6: caps from the lease, clamped again (`planLoadProfile`) and a third time inside `script.js`; ramp in 3 steps of at most ~34% of the VU cap, max 10 s per step; GET only, `redirects: 0`; aborts at error rate > 10% (`abortOnFail`, after 5 s) or at the request cap; per-VU pacing keeps rate <= `maxRps`.
- ZAP: **passive only**: fixed argv in `zap/entrypoint.sh`, no active-scan, alpha-rule or AJAX-spider flags exist in the recipe; ZAP and `load` runs need 5a's well-known-file ownership proof.
- Playwright/axe: same-origin, GET page loads only (no forms, clicks or logins), max 25 pages, depth 2, no query strings, stateful paths skipped, request cap = lease cap; axe `html`/selectors dropped in the container.
- Lighthouse runs with `--throttling-method=provided` (real load, no modelling). If a report says `simulate` (or omits it) the numbers go to `live_estimates` and never count as assessed data.
- AI: none of these runners calls an LLM.

## Web (5c owns the pages; 5b only defines data)
`GET /v1/live-results/audits/:auditId` -> `LiveResultsResponse` (`runs[]` each with `environment`, `measuredAt`, `host`, `measurements`, separate `estimates`, `pages`, `load` with `caps`). Page copy that must hold: "Measured from the platform runner network, not your visitors"; "Passive scan, cannot prove the site is secure"; "Automated accessibility rules find only part of the problems"; killed/aborted/unavailable runs show their reason and are never green. Menu links: none new (5c owns `/live`).

## CI jobs
- `pnpm --filter @audit/live-runner test` (parsers, crawl policy, load planner), existing audit-worker vitest picks up `runners/live/*.test.ts`, existing API jest picks up `live-results.service.spec.ts`. Add `0028` to the migration-apply step.
- Optional manual workflow: build the four images (no run). Do not run live tools in CI; if ever done, only against a local test server on loopback inside an isolated runner, never the public egress path.

## Legal notes (counsel before `FEATURE_LIVE_SCAN_ENABLED=true`)
- **k6 is AGPL-3.0.** Used unmodified from the upstream image as a separate process that only runs our script; never linked, bundled or modified. Sign-off on this packaging is a Phase 5 acceptance item (docs/12). Any patch to k6 changes the analysis.
- ZAP: Apache-2.0; Lighthouse: Apache-2.0; Playwright: Apache-2.0; **axe-core: MPL-2.0** (file-level copyleft, used unmodified); Chromium and base images carry many licences. All **to be verified on pin**, not asserted here. Keep a third-party notice list for the images (SBOM from the build).
- Live scanning sends real traffic to third-party-reachable systems: only verified targets (5a), the owner's recorded G5 acknowledgement, caps and kill switch. The user-agent strings identify the platform and say the test is owner-authorised. Hosting providers may require notice (stated in the G5 text). Do not market ZAP output as a penetration test.
- Stored data from targets is limited to paths, status codes, numbers and tool text; query strings are stripped to avoid retaining tokens or personal data. Retention: these tables should join the org retention sweep (hub, `retention_sweep` function) - **not done here**.

## Open questions
1. 5c's web code assumed `GET /live-results?projectId=` with a differently shaped DTO (`lighthouse`, `load`, `zap`, `accessibility`, `estimates` lists). 5b exposes per-audit `GET /live-results/audits/:auditId` with `runs[]`. One side must adapt; 5b's shape is the one backed by tables. ZAP findings live in the normal findings API (module 07), not in `live-results`.
2. How does the audit worker obtain a `live`-scope token per job (and should it be audit-bound)? 5a's token has no audit id.
3. Should module 15 live checks be mandatory once the flag is on for an org? Currently non-mandatory everywhere.
4. Pin exact tool versions and capture real sample outputs to replace the hand-written fixtures (first install).
5. Per-run egress rule restricting the container to `pinnedIp:port` (operator tooling) and ZAP-internal request/rate options: needs pinned ZAP version.
6. Retention of the six tables (hub sweep) and an owner/admin role guard on `PUT live-results/audits/:auditId/target`.
