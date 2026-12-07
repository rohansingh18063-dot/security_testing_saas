# a5-tests-findings: tenant-isolation tests for the findings engine

Files (all under `tests/tenant-isolation`): `setup/findings-seed.ts`, `findings-catalog.test.ts`, `findings-lifecycle.test.ts`, matrix rows in `matrix.test.ts`, README table.

## Integrator actions
- Shared files, Nest modules, env vars, npm deps, worker registrations: none.
- CI: the existing tenant-isolation job already runs every `*.test.ts` here; it must run AFTER migration 0010 is applied (tests fail on a missing `findings` table otherwise).
- `catalog.test.ts` was NOT edited (parallel-edit risk); `findings-catalog.test.ts` covers the three tables. Optionally add them to its `expected` list.

## Assumptions to reconcile with migration 0010 (tests were written without running it)
1. Columns exactly as contract 3 (`findings`, `finding_occurrences(org_id, finding_id, audit_id, audit_finding_id, file_path, line, detected_at)`, `finding_events(org_id, finding_id, type, actor_user_id, justification, payload)`). `severity_basis` is supplied as `'{}'`.
2. `findings` UPDATE is granted to `audit_app` (table or column level); DELETE/TRUNCATE are not granted on any of the three tables; `finding_events` has no UPDATE.
3. `finding_occurrences` append-only-ness is not stated in the contract, so own-org UPDATE is `any` in the matrix.
4. Justification evidence = a `finding_events` row for the same finding, same transaction, non-blank `justification` (any event type; tests use `accept_risk` / `false_positive`). A justification committed in an earlier transaction must NOT count.
5. Verified evidence = event type `verified` for the same finding, same transaction, non-empty payload (tests use `{auditId, scanner, scannerVersion}`).
6. Legal/illegal table: legal pairs are those stated in the contract; `reopened -> acknowledged / accepted_risk / false_positive / verified_resolved` is ASSUMED legal (`ASSUMED_LEGAL` in `findings-lifecycle.test.ts`). Illegal pairs include `acknowledged -> open`, `accepted_risk|false_positive -> acknowledged`, `verified_resolved -> acknowledged|accepted_risk|false_positive|open`, `open -> reopened`. If the trigger or `canTransitionFinding` differs, change the lists in that file.
7. Parent-visibility triggers: BEFORE INSERT row triggers on all three tables reject a B-labelled row that references A's project, audit, `audit_findings` row or finding (FK checks bypass RLS). The catalog test only checks that some BEFORE INSERT row trigger exists; trigger names are not asserted.
8. Immutable-column rejection may come from the trigger or from column-level grants; both satisfy the tests.
9. Status CHECK violations are expected as SQLSTATE 23514, duplicates 23505, missing privilege 42501.
