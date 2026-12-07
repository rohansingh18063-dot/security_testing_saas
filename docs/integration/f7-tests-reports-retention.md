# f7-tests-reports-retention

Integrators: nothing to wire. Tests are picked up by the existing vitest glob in `tests/tenant-isolation`.

- Files: `tests/tenant-isolation/reports-retention.test.ts` (new), `tests/tenant-isolation/README.md` (edited).
- Depends on migration 0012 being applied (table/column names and grants as written in `0012_reports_retention.sql`) and on `setup/db.ts` (`seedOrg`, `runAs`, `asMigrator`, `migratorPool`, `appPool`) unchanged.
- No shared files edited, no new dependencies, env vars or CI jobs. `matrix.test.ts` and `catalog.test.ts` were deliberately not edited (other workstreams edit them); the matrix rows are in the new file.
- Written, not run. Points to verify at first run:
  - Seed inserts go through `audit_migrator` with tenant GUCs set (same as `seedOrg`).
  - The `source_deletions` own-org UPDATE row is `set error = error` and relies on a same-status update passing the guard trigger.
  - `org_policies` default expressions are asserted as the literal strings `30` / `90` (`pg_get_expr`).
- If migration 0012 changes grants (for example narrows `uploads` UPDATE), update `updatableColumns` expectations in the file.
