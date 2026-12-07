# Integration notes (Sprints 6-12 wave)

Sprints 6-12 were built in parallel by 32 agents in 7 workstreams. By rule, those agents did not edit shared hub files (shared `index.ts`, `app.module.ts`, runner registry, env schema, `.env.example`, CI, sidebar, docs hubs). Each agent instead wrote one note here that lists exactly what must be wired. A second group of integrators then applied the notes. Nothing has been run; every statement in these files is from reading or writing code, not from a test.

## Two kinds of file

1. **Agent notes** (`<key>.md`): written during the build, one per agent. They say what files the agent made, which hub edits it needs, which contract it assumed from other agents, and what it could not verify. They are history; they are not updated after integration.
2. **Integration logs** (`INTEGRATION-LOG-<key>.md`): written by the integrators. They say what was changed in the hub files, what was checked, and what is still open. Read these for the current state.

## Agent notes by workstream

| Key | Workstream | What it covers |
|---|---|---|
| a1 | A findings: shared | severity, fingerprint, standards, lifecycle, findings API types |
| a2 | A findings: db | migration 0010 (findings, occurrences, events, guard triggers) |
| a3 | A findings: api | findings promotion hook, findings routes, CSV export |
| a4 | A findings: web | Findings list and detail pages |
| a5 | A findings: tests | tenant-isolation tests for the findings tables and lifecycle |
| b1 | B coverage: shared | planned checks, score formula, overview types |
| b2 | B coverage: db | migration 0011 (check_results, score_summaries) |
| b3 | B coverage: api | checks and scores hook, overview and coverage routes |
| b4 | B coverage: web | Overview, Coverage, Risk and trends pages |
| b5 | B coverage: tests | tenant-isolation tests for coverage and scores |
| c1 | C appsec: rules | 12 JS/TS Semgrep rules |
| c2 | C appsec: rules | 9 Python Semgrep rules |
| c3 | C appsec: worker | AppSec runner (module 01) |
| c4 | C appsec: shared and api | AppSec and Infrastructure API and types |
| c5 | C appsec: web | AppSec and Infrastructure pages |
| c6 | C appsec: tooling | rule test and accuracy scripts, rules authoring guide |
| d1 | D infra: scanner | Trivy config mode and adapter |
| d2 | D infra: worker | Infrastructure runner (module 13) |
| e1 | E history: shared and api | audit compare |
| e2 | E history: web | history by project, compare page, tech inventory |
| f1 | F reports: shared | report manifest and renderers, settings types |
| f2 | F reports: db | migration 0012 (reports, source deletions, retention) |
| f3 | F reports: api | reports routes and signed links |
| f4 | F reports: api | settings, audit log, deletion queue, retention sweeper, worker token scope |
| f5 | F reports: web | reports list and preview pages |
| f6 | F reports: web | settings pages |
| f7 | F reports: tests | tenant-isolation tests for reports and retention |
| g1 | G hardening: api | TOTP MFA and migration 0013 |
| g2 | G hardening: web | MFA login step and account security page |
| g3 | G hardening: api | session idle timeout (migration 0014) and Redis login throttle |
| g4 | G hardening: ci | dogfood audit script and workflow |
| g5 | G hardening: docs | security review, external review brief, acceptance list, accuracy template |

## Integration logs

| File | Integrator | Scope |
|---|---|---|
| INTEGRATION-LOG-api-core.md | api-core | `app.module.ts`, env schema, `.env.example`, finish-hook call, auth module and throttle wiring |
| INTEGRATION-LOG-shared.md | shared | `packages/shared/src/index.ts` re-exports, name clashes, `IMPLEMENTED_MODULES` |
| INTEGRATION-LOG-web-nav.md | web-nav | sidebar, hub cards, security tabs, links, accessibility sweep by reading |
| INTEGRATION-LOG-worker.md | worker | runner registry, worker config, README |
| INTEGRATION-LOG-docs-ci.md | docs-ci | `.github/workflows`, decision records D-2026-21 to 26, status file, known unknowns, HANDOFF, README (this wave's docs and CI) |

If a log file named in this table is missing, that integrator did not finish or did not write a log.

## How to use these files

- Starting the first test run: read `docs/sprints-6-12-status.md`, then the `Open` section of each integration log.
- A first-run failure at a hub file: find the owning agent note by the key above and compare the assumed contract with what exists.
- Unverified assumptions from all notes are collected in `docs/known-unknowns.md` under "Sprints 6-12 additions".
