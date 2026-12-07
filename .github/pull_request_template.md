## What and why

<!-- One or two sentences. Link the sprint item or decision record (D-YYYY-NN). -->

## Checklist

- [ ] Tests added for safety rules touched (tenant isolation, ZIP ingestion limits, scanner sandbox)
- [ ] No mock data: nothing in `apps/web/src` or `apps/api/src` imports mocks, fixtures or demo seeds
- [ ] Coverage states preserved: every check still ends as one of the five outcomes and none is silently dropped or shown as "passed"
- [ ] Every new table has a tenant column, RLS policy and a case in the isolation test matrix
- [ ] No real secrets or credentials added (fixture secrets are fake only)
- [ ] Scanners still only read the scanned code; nothing executes uploaded code
- [ ] `@audit/shared` contract changes are additive only
- [ ] Docs or decision records updated if behaviour or scope changed

## Notes for the reviewer

<!-- Risks, follow-ups, anything not done. -->
