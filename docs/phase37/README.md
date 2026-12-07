# Phase 3-7 merge: what moved where

Date: 2026-12-02. The staging tree `phase37/` (Phases 3 to 7) was copied into the live repo at the same relative paths. `phase37/` itself is left intact. First-run test results are in `docs/test-run/phase37-*.md`; the copy log is `docs/test-run/phase37-m1-copy.md`. Plan: `phase37/INTEGRATION-PLAN.md`.

## Where things went

| Staged path (`phase37/...`) | Live path | Notes |
|---|---|---|
| `integration/*.md` (22 notes) | `docs/phase37/notes/` | Builder notes 3a to 7e, `WORKER-SCOPE-EDIT.md`, `ENV-ADDITIONS.md`; the saved live `/settings/security` page is `live-settings-security-page.tsx.bak.txt` |
| `docs/*.md` (8 files) | `docs/` | llm-gateway, sandbox-gate-G4, github-write-scope, live-gate-G5, sso, key-management, soc2-readiness, operational-readiness-checklist |
| `packages/shared/src/*` | `packages/shared/src/` | New contract files (llm, ai-context, ai-annotation, checks-3d, sandbox, remediation, github-write and the live, advisory, enterprise ones) re-exported from the barrel |
| `apps/api/src/<module>/` | `apps/api/src/<module>/` | llm, ai, t2, sandbox, remediation, github-write, live-targets, live-results, advisory, readiness, reports-pdf, sso, rbac, crypto-keys, residency, billing, notifications, monitoring, compliance, support-access |
| `apps/api/db/migrations/0021..0034` | same | 14 files: 0021 llm, 0022 ai_annotations, 0023 reserved_noop, 0024 remediation, 0025 github_write_prs, 0026 sandbox_runs, 0027 live_targets, 0028 live_results, 0029 advisory_readiness, 0030 report_pdf, 0031 sso_mfa_rbac, 0032 tenant_keys_residency_byok, 0033 billing_notifications_monitoring, 0034 compliance_support_status |
| `apps/web/src/...` | same | AI, fixes, live, advisory and enterprise pages and components; some are held until adapted to the real API (plan C8 to C11) |
| `workers/audit-worker/src/{ai,jobs,runners}` | same | AI context builder, ai-triage and verify-fix jobs, T2 and breadth runners |
| `workers/sandbox-runner/**`, `workers/live-runner/**` | same | New workspace packages `@audit/sandbox-runner`, `@audit/live-runner` |
| `rules/semgrep/{auth,errors,reliability,ai-security,test-audit,breadth}`, `rules/fix-templates` | same | Rule ids `t2-*` and breadth ids are filtered out of module 01 |
| `infra/sandbox/**` | same | Mode B image, seccomp and AppArmor profiles, registry proxy, escape suite (never run in CI) |
| `tools/ai-metrics/**` | same | New workspace package `@audit/ai-metrics` |
| `fixtures/injection-corpus/**` | same | 63 hostile cases for the AI context builder |
| two test files from `apps/api/src/remediation/tests-*` | `tests/tenant-isolation/remediation-db.test.ts`, `workers/audit-worker/src/jobs/verify-fix.test.ts` | Moved, no originals left |

Collisions: `apps/web/src/app/settings/security/page.tsx` was overwritten by the staged page (live copy saved in `docs/phase37/notes/`); `apps/web/src/app/performance/page.tsx.phase37` was NOT applied and needs a hand merge. `apps/web/src/app/settings/compliance` holds only a README on purpose (no customer compliance API exists).

## Decision records

D-2026-33 to D-2026-45 in `docs/decisions/` (status "Proposed - owner to confirm"); the owner sheet is `docs/OWNER-DECISIONS.md` Part 5. Unverified assumptions are appended to `docs/known-unknowns.md` ("Phase 3-7 merge").

## Flags (all default OFF; CI sets none)

`FEATURE_AI_ENABLED`, `FEATURE_MODE_B_ENABLED`, `FEATURE_REMEDIATION_WRITE_ENABLED`, `FEATURE_LIVE_SCAN_ENABLED`, `FEATURE_BILLING_ENABLED`, plus `SANDBOX_WORKER_ENABLED`, `MONITORING_ENABLED`, `CRYPTO_ROTATION_JOB_ENABLED`. `RESIDENCY_ENFORCEMENT` defaults to `record_only`. Gates G3 to G6 are NOT MET.

## CI

`.github/workflows/ci.yml`: the migration check now requires 0001-0034 contiguous; new jobs `phase37-packages` (sandbox-runner, live-runner, ai-metrics, fix-template loader test) and `ai-injection-corpus`; `scripts/test-semgrep-rules.*` validate and test each new rule folder; the manual image-build job also builds the sandbox and the four live images. The sandbox escape suite and any live tool are not run in CI.
