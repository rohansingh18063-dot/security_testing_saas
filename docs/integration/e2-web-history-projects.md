# e2-web-history-projects (workstream E, web)

## Shared files to re-export (packages/shared/src/index.ts)
- This part only imports types: `AuditCompareResponse` (compare-api.ts, owner shared-compare), `FindingSummaryDto` (findings-engine-api.ts), `ProjectOverviewDto` / `ScoreSummaryDto` (overview-api.ts). All must be re-exported from `@audit/shared`.
- Also uses existing `AuditProfile`, `AuditStatus`, `AuditSummaryDto`, `DetectionResult`.

## Nest modules, env vars, npm deps, worker, CI
- None.

## Web
- Menu: no change. History already exists in the Sidebar.
- New routes: `/history/compare` (query `base`, `head`), `/projects/[id]/tech`.
- `/history` accepts `?projectId=` (used by the project Audits tab).
- Project tab links target `/findings?projectId=<id>` (workstream A page should read `projectId`) and `/settings`.
- Needs API: `GET /v1/audit-compare?base&head`, `GET /v1/projects/:id/overview` (B), existing `/v1/audits`, `/v1/projects/:id/detection`.

## Notes
- The history page has no branch filter: audits come from ZIP uploads, which carry no branch. The page says so.
- `src/app/projects/[id]/page.tsx` edit is surgical (tab strip + `ProjectScoreTiles`).
- Tests (written, not run): `components/history/history-helpers.test.ts`, `tech-rows.test.ts`.
