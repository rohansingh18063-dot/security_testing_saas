# b5-tests-coverage: integration notes

Files: `tests/tenant-isolation/coverage-scores.test.ts` (new), `tests/tenant-isolation/README.md` (edited).

- Shared files, Nest modules, env vars, npm dependencies, runners, web links: none.
- CI: no change. The existing `pnpm --dir tests/tenant-isolation test` picks the new file up. It needs migrations up to 0011 applied, or it fails on missing tables.
- Matrix rows went into a separate file, not `matrix.test.ts`, so parallel workstreams do not collide on that file. `catalog.test.ts` hard-coded lists were not edited. Its generic org_id loop already covers both tables.

Assumptions to verify against migration 0011 (owner db-coverage) after Integrate:
1. Column names: `check_results(org_id, audit_id, module_id, check_id, outcome, reason_code, reason, mandatory)` and `score_summaries(audit_id, org_id, formula_version, summary, partial, readiness)`. All NOT NULL columns other than those must have defaults, because the test inserts only those.
2. `audit_app` has only SELECT and INSERT (no column-level UPDATE) on both tables.
3. Both tables have a BEFORE INSERT row trigger rejecting a parent audit that is not visible in the same org. The trigger name is not asserted.
4. `score_summaries.readiness` accepts `'not_ready'`, and `formula_version` accepts `'1.0.0'`.
5. A unique key covers exactly (audit_id, module_id, check_id) as a unique index or constraint. `score_summaries` has PRIMARY KEY (audit_id).
6. The outcome CHECK mentions the five state literals in its definition text.
7. The test setup (`setup/db.ts`) is unchanged. The new test seeds its own committed rows through `migratorPool`, with the tenant GUCs set because FORCE RLS applies to the owner.
