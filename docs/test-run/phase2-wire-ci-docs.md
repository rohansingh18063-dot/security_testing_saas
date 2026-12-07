# Phase 2 wiring: CI, semgrep scripts, decision records, docs (nothing installed or run)

Checks done: `bash -n scripts/test-semgrep-rules.sh` (ok), `yaml.safe_load` of ci.yml (ok). Nothing executed in Docker.

## Edited
- .github/workflows/ci.yml: tenant-isolation job now applies all migrations on disk (migrate.ts already reads the directory), then verifies by loop over 0001..0020 against the files on disk and `schema_migrations` (replaces the hardcoded "14 files, last 0014", which was already stale after 0015); asserts at least 19 applied and last >= 0019. semgrep-rules job: comments and step name now cover api-routes (the script runs both suites). scanner-image-build: new step builds audit-github-clone and audit-scanner-gitleaks-git (Dockerfile.git) after `sh -n` on clone.sh and scan-git.sh; quality is already built by the existing workers/scanners/*/Dockerfile loop. All other jobs kept unchanged. The change gate regex `^(rules/|...)` already covers rules/semgrep/api-routes.
- scripts/test-semgrep-rules.sh and .ps1: two suites, both must pass: (1) all rules vs rules/semgrep/tests (unchanged args), (2) `--config /rules/api-routes /rules/tests/api-routes`. Same sandbox flags. Extra existence checks for the api-routes dirs (exit 2).
- docs/decisions/D-2026-27 to D-2026-31 (new): template of docs/13 section 10, status "Proposed - owner to confirm", reviewers' open decisions from INTEGRATION-PLAN section 5 distributed by topic (plan numbering kept).
- docs/known-unknowns.md: appended "Phase 2 additions" (GitHub, quality/architecture, API/DB, suppressions/SARIF tables).
- docs/phase2/README.md (new): what moved where.
- README.md: repo layout rows (migrations 0001-0019, new API modules, shared contracts, scanners, workers/github-clone, api-routes rules, tenant-isolation, docs/phase2).

## Choices and conflicts
- The task said migrations "0001-0020"; only 0001-0019 exist. The CI loop covers numbers up to 0020 and tolerates a missing 0020; it does not invent one.
- Semgrep suite 2 overlaps suite 1 (--config /rules is recursive); kept anyway so api-routes failures are reported by name. If semgrep pairs tests by base name across directories, a name clash between api-routes and other rule files would show in suite 1 first.
- ci.yml `pnpm install --frozen-lockfile` will fail until pnpm-lock.yaml includes mermaid (web) from the install step.

## Open
- tests/tenant-isolation/catalog.test.ts and matrix.test.ts not extended for github_* tables (not my files); no isolation tests exist yet for tables of 0017, 0018, 0019.
- tests/tenant-isolation/README.md merge of docs/phase2/notes/README-phase2.md not done.
- CI step `Install isolation test dependencies` uses --ignore-workspace in tests/tenant-isolation; unchanged.
- Quality image has no package-lock.json; ingest-sandbox checks.ts re-export not done.
- docs/HANDOFF.md intentionally untouched.
