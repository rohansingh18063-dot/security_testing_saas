# Phase 2: what moved where

Status: merged into the live repo, NOT yet installed, type-checked or tested at the time of writing. Check `docs/test-run/phase2-*.md` for the results of the test run that follows the merge.

Phase 2 was written in a staging tree `phase2/` (about 248 files). The owner authorised the merge; the staged files were copied to the same relative path in the live repo (identity mapping), then the hub files were edited by hand. The staging tree and its notes stay in place for reference and are not part of the product.

## Where things are

| Staging item | Live location |
| --- | --- |
| `phase2/INTEGRATION-PLAN.md` | Not copied. Source of the open decisions, now in `docs/decisions/D-2026-27` to `D-2026-31` |
| `phase2/integration/*.md` (builder notes, a1 to f1) | Not copied. Unverified assumptions are summarised in `docs/known-unknowns.md` ("Phase 2 additions") |
| `phase2/docs/github-action-gate.md`, `incremental-scans.md` | `docs/phase2/github-action-gate.md`, `docs/phase2/incremental-scans.md` (the plan said `docs/`; they were placed here) |
| `phase2/tests/tenant-isolation/README-phase2.md` | `docs/phase2/notes/README-phase2.md`. Still to be merged into `tests/tenant-isolation/README.md` |
| `phase2/packages/shared/src/*` (13 files) | `packages/shared/src/`, exported through `index.ts`. The `checks-phase2*.ts` files were folded into `checks.ts` (see `phase2-wire-shared.md`) |
| `phase2/apps/api/db/migrations/0016` to `0019` | `apps/api/db/migrations/` (0016 GitHub, 0017 architecture and quality, 0018 API inventory and DB schema, 0019 suppressions and manifests). There is no 0020 yet |
| `phase2/apps/api/src/{github,architecture,api-inventory,suppressions,sarif}` | Same paths under `apps/api/src/` |
| `phase2/apps/web/src/{app,components,lib}/...` | Same paths. The Phase 1 stubs `integrations/page.tsx` and `architecture/page.tsx` were replaced |
| `phase2/rules/semgrep/api-routes`, `tests/api-routes` | `rules/semgrep/api-routes`, `rules/semgrep/tests/api-routes` |
| `phase2/workers/github-clone` | `workers/github-clone` |
| `phase2/workers/scanners/{quality,gitleaks/Dockerfile.git,semgrep/targets.sh,src/...}` | Same paths under `workers/scanners/` |
| `phase2/workers/audit-worker/src/{jobs,runners,incremental}` | Same paths. `api-client.phase2*.ts` were merged into `api-client.ts` and left as one-line stubs |
| `phase2/tests/tenant-isolation/{github-*.test.ts,setup/github-seed.ts}` | `tests/tenant-isolation/` (vitest picks them up automatically) |

Per-step records: `docs/test-run/phase2-m1-copy.md` (copy), `phase2-wire-shared.md`, `phase2-wire-worker.md`, `phase2-wire-web-nav.md`, `phase2-wire-ci-docs.md` (CI, scripts, docs).

## Modules

| Module | Name | Runner | Page |
| --- | --- | --- | --- |
| 03 | API inventory | `runners/api-discovery.ts` | `/security/api` |
| 04 | Database schema | `runners/db-static.ts` | `/security/database` |
| 09 | Code quality | `runners/quality.ts` | `/quality` |
| 10 | Architecture | `runners/architecture.ts` | `/architecture` |
| 06 history | Secrets in git history (GitHub sources) | `runners/secrets-history.ts` | Secrets page |

## Not built

- GitHub Action / CLI gate (EU Cyber Resilience Act question open): `github-action-gate.md`.
- `GET /v1/internal/audits/:id/incremental-base`, so incremental scans stay off (module 01 is always full).
- OAuth-on-install for GitHub installation ownership (a production blocker), webhook rate limits, a sync failure list, "Hide this finding".

## Decisions

D-2026-27 GitHub App, D-2026-28 quality and architecture, D-2026-29 API and DB static analysis, D-2026-30 suppressions, standards and incremental scans, D-2026-31 SARIF and the Action gate. All "Proposed - owner to confirm".
