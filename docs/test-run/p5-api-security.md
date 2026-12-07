# p5: apps/api src/security, src/security-modules, src/org-settings

## Commands and results
- `pnpm --filter @audit/api exec tsc --noEmit`: initial run had errors in my directories (noUncheckedIndexedAccess: deletion-internal, org-policy, source-deletion, retention-sweeper, audit-log spec, deps spec). Fixed; now 0 errors under src/security, src/security-modules, src/org-settings (errors elsewhere belong to other owners: audits/, ingest/, ...).
- `pnpm exec jest src/security src/security-modules src/org-settings` (in apps/api; jest is the runner): 13 suites, 140 tests, all pass (was 3 failing before fixes; see below).
- Migration 0015 checked against the running audit-postgres-1 (function exists, owner audit_migrator, SECURITY DEFINER, STABLE, callable as audit_app, returns 0 rows on the current data). It was NOT exercised with seeded expired data (the logic is only unit-tested through mocks).

## Fixes
- Open item 1: security.service.ts, security-modules.service.ts, deps.service.ts. Outcome (passed/failed) and summary.total/bySeverity now come from a per-audit grouped COUNT (SEVERITY_COUNTS_SQL in security.mapper.ts). The item list is capped PER AUDIT with row_number() (5000 findings; deps: 20000 for the upgrade plan, 500 items shown); previously one LIMIT 5000 over all projects. Specs added in all three service specs: low-only project still `failed` while another project exceeds the cap.
- Open item 2: migration 0015_retention_sweep.sql; RetentionSweeperService.sweepAll (daily + 60 s after start, off when NODE_ENV=test, withoutTenant call, per-row failure isolated, max 500 per run); SourceDeletionService.requestSystemDeletion (same row + 'deletion' job as the manual endpoint, system user id, requested_by NULL, audit_log actor_type 'system'); source-retention-zero.hook.ts (order 30, completed/completed_partial only, policy 0 only, skipped when no undeleted source or another audit of the project is active). Specs: src/org-settings/retention.spec.ts (17 tests).
- Test mistakes fixed (not weakened): org-policy.service.spec (asserted llm_policy absent from the whole UPDATE, but RETURNING lists it; now checks the SET part), deletion-internal.service.spec (sent a 5000 char error, schema caps at 2000, so the sanitiser was never reached; now 1900 chars so the 300 char cap is what is tested).

## Notes for the owner / others
- CI and test notes: migrations 0001-0015 must all run (0015 required for the sweeper; without it sweepAll logs an error each day and does nothing). DB agent p10 informed via CONTRACT-CHANGES.md.
- The migration lists a project if ANY undeleted object is older than the cutoff (as specified); the deletion then removes ALL of that project's source, including newer objects. The older manual sweepOrg uses the newest object instead. Decide which semantics you want.
- Retention-zero enqueues 1.5 s after the finish hook (the hook runs inside the finish transaction, so enqueue-after-commit is approximated with a timer). If the process dies in that window the deletion row stays 'queued' and blocks manual deletes for that project until handled; a reconciler for stale queued deletions is not built.
- OrgSettingsModule must be imported in AppModule and FinishHooksModule must be loaded (global) for the hook to register.
