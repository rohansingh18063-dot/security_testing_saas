# Phase 2 merge, step m1: copy staged tree into live repo

Commands: file list from `find phase2 -type f` minus exclusions; collision test with `[ -e target ]`; `cp -p` with `mkdir -p`; byte-compare (`cmp`) of every copied file against its staged source (0 differences). No install, no tests, no content edits.

## Counts
- Staged files total: 248
- Excluded (not copied to their identity path): phase2/INTEGRATION-PLAN.md (1), phase2/integration/** (builder notes), phase2/docs/** (2), tests/tenant-isolation/README-phase2.md (1)
- Copied to identity path in live repo: 221
- Placed under docs/phase2/: github-action-gate.md, incremental-scans.md (the plan maps these to docs/, the task directed docs/phase2/; integrators may move them)
- Placed under docs/phase2/notes/: README-phase2.md (plan says "merged into live tests/tenant-isolation/README.md, not kept"; merge still to be done by integrators)
- README-0016.md and the other READMEs the plan lists as "same" were copied normally (the plan does not mark them merged-not-copied).

## Collisions (2, both expected, both REPLACE stubs per plan)
- apps/web/src/app/integrations/page.tsx (live 800 bytes, "Not available in Phase 1" EmptyState stub; replaced by 10184-byte staged page)
- apps/web/src/app/architecture/page.tsx (live 818 bytes, same placeholder stub; replaced by 1408-byte staged page)
Both live files were confirmed to be the untouched placeholder (EmptyState, "planned for Phase 2") and not mentioned in any docs/test-run report, so they were overwritten.

## Unexpected collisions
None. No `.phase2` files were created.
