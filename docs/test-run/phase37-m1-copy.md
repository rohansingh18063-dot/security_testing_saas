# Phase 3-7 merge, step m1: copy

- phase37/ files: 759. Excluded: INTEGRATION-PLAN.md, README.md (2). Copied: 757, all byte-identical (cmp), 0 mismatches.
- integration/** (22 files) -> docs/phase37/notes/
- phase37/docs/** (8 files) -> docs/ (none existed already, so docs/phase37/ not needed)
- Moved test files: remediation-db.test.ts -> tests/tenant-isolation/; verify-fix.test.ts -> workers/audit-worker/src/jobs/. No originals left in apps/api/src/remediation/tests-*.
- Migrations 0021-0034: 14 files present (0023 included).
- No content edits, no install, no tests. phase37/ left intact.

## Collisions (2)
1. apps/web/src/app/settings/security/page.tsx: OVERWRITTEN by staged page (planned). Live copy saved at docs/phase37/notes/live-settings-security-page.tsx.bak.txt.
2. apps/web/src/app/performance/page.tsx: UNEXPECTED. Not overwritten; staged file at apps/web/src/app/performance/page.tsx.phase37. Needs owner/integrator decision (merge by hand, then remove .phase37).
