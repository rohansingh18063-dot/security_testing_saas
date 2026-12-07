# b1 shared coverage and scores (workstream B)

Files: `packages/shared/src/checks.ts`, `scores.ts`, `overview-api.ts`, `checks.test.ts`, `scores.test.ts`.

## Shared index re-exports (packages/shared/src/index.ts)
- `export * from './scores.js';`
- `export * from './overview-api.js';`
- checks.ts: do NOT use `export *`. `PlannedCheck` clashes with the existing one in `audit-plan.ts`. Use:
  `export { MODULE_CHECKS, plannedChecksFor, genericCheckId } from './checks.js';`
  `export type { PlannedCheck as ModulePlannedCheck } from './checks.js';`
  (checks.ts also exports the alias `ModulePlannedCheck`, so `export { MODULE_CHECKS, plannedChecksFor, genericCheckId, type ModulePlannedCheck }` works too.) API code inside the repo can import `PlannedCheck` directly from `@audit/shared` only if the alias is not used, so consumers should use `ModulePlannedCheck`.
- New names to confirm free (grepped, no clash): ScoreSummary, ModuleScore, Readiness, ScoreInput, ScoreInputModule, computeScores, SCORE_FORMULA_VERSION, SEVERITY_WEIGHTS, CONFIDENCE_FACTORS, COUNT_CAP, MODULE_CRITICALITY, DEFAULT_MODULE_CRITICALITY, criticalityOf, ScoreSummaryDto, OverviewResponse, CoverageResponse, ProjectOverviewDto.

## Facts for other parts
- Outcome type is `CheckOutcome` (outcome.ts), not `OutcomeState`. Inputs use it.
- `computeScores` reuses `computeCoverage` and `applyScoreConstraints` from `coverage.ts`.
- Unknown modules: `plannedChecksFor` gives one NON-mandatory check `<moduleId>_module`.
- Score summary JSON (`score_summaries.summary`) is the `ScoreSummary` object; `partial` column = `overall.partial`; `readiness` column = `readiness`.
- Formula choices left open by Doc 09 are documented at the top of scores.ts (count cap 10 per severity, overall = criticality-weighted mean of displayed module scores, all-not_applicable modules excluded from overall).
- Readiness: `not_ready` when no score, any mandatory check failed, or a confirmed/likely critical finding; `conditionally_ready` when partial, coverage < 1, confirmed/likely high finding, or score < 80; otherwise `ready_assessed_scope`.

## No env vars, npm dependencies, Nest modules, worker or CI changes
Tests use vitest only (already used by the package), with a seeded PRNG instead of fast-check.
