# b4-web-overview-coverage (workstream B, web)

Pages: `/` (replaced), `/coverage`, `/risk-trends`. Data only from `GET /v1/overview` and `GET /v1/audits/:id/coverage`.

## Shared files to re-export (packages/shared/src/index.ts)
Web imports these from `@audit/shared` and will not compile until they are exported (files owned by the shared-coverage-scores part):
- `./checks.js`, `./scores.js`, `./overview-api.js`
- Names used: values `SEVERITY_WEIGHTS`, `CONFIDENCE_FACTORS`, `getModuleInfo` (already exported); types `ScoreSummary`, `ScoreSummaryDto`, `OverviewResponse`, `CoverageResponse`, `ProjectOverviewDto`.
- `getAuditScores` is typed to return `ScoreSummaryDto` (contract 4).

## Nest modules, env, npm deps, runners, CI
None for this part.

## Web links
- Sidebar: `/coverage` and `/risk-trends` have no menu entry yet. Add them under Overview in `Sidebar.tsx` (and `ModuleTheme.ts` routes resolve to Overview via the `/` prefix only for exact `/`; `matchModule('/coverage')` returns undefined, so the pages pass `module="overview"` to `PageHeader` explicitly).
- Workstream E can call `getProjectOverview` / `useProjectOverview(projectId)` from `@/lib/overview-api`.

## Notes
- API fields assumed: `coverageHealth.partialPct` is ignored; the percentage is computed from `auditsPartial / auditsTotal`, so its scale does not matter. `recentAudits[0]` is assumed newest first (used for the coverage page's "Latest audit" detail).
- `moduleMatrix` outcomes outside the five known values display as "Not assessed", never "Passed".
- `attention[].href` is linked only when it is a same-site path.
- Formula weights in the popover come from the shared constants; the formula version shown is the stored `formulaVersion`. Bump both together.
- Chart palette (`components/overview/palette.ts`) could not be checked against the approved mockups or the dataviz validator (neither was found in the repo). Severity colours are by hue; confidence is by fill pattern. Re-check when mockups are available.
- Tests written, not run: `chart-scale.test.ts`, `format.test.ts`.
