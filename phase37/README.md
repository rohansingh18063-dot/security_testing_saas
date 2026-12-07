# phase37: staged Phases 3 to 7

Built only, never compiled or run. This folder mirrors the repo layout; nothing in it is live. Start with `INTEGRATION-PLAN.md` (merge order, hub edits, conflicts, gate register, test plan). Per-workstream detail is in `integration/<key>.md`.

All risky features are built but OFF: `FEATURE_AI_ENABLED`, `FEATURE_MODE_B_ENABLED`, `FEATURE_REMEDIATION_WRITE_ENABLED`, `FEATURE_LIVE_SCAN_ENABLED`, `FEATURE_BILLING_ENABLED` all default to false. Gates G3 to G6 are not met.

| Key | Phase | Workstream | Migration | Note |
|---|---|---|---|---|
| 3a | 3 | LLM gateway: tiers, redaction, budgets, cache, settings API | 0021 | `integration/3a-llm-gateway.md` |
| 3b | 3 | AI context builder, injection screen, output parser, 63-case corpus | none | `integration/3b-context-builder.md` |
| 3c | 3 | AI triage, explanations, correlation, narratives (annotations only) | 0022 | `integration/3c-ai-triage.md` |
| 3d | 3 | T2 modules 02, 11, 19, 20, 12 static, Semgrep rules | none (0023 unused, see plan) | `integration/3d-t2-modules.md` |
| 3e | 3 | AI web UI and settings | none | `integration/3e-web-ai.md` |
| 4a | 4 | Mode B sandbox runner and gate (G4) | 0026 | `integration/4a-sandbox-mode-b.md` |
| 4b | 4 | Fix templates, patches, validation, verification | 0024 | `integration/4b-patches.md` |
| 4c | 4 | GitHub write scope and pull requests | 0025 | `integration/4c-github-write.md` |
| 4d | 4 | Fix Center web (HOLD: contract mismatch) | none | `integration/4d-web-fix-center.md` |
| 5a | 5 | Live-scan guard, target ownership, kill switch (G5) | 0027 | `integration/5a-live-guard.md` |
| 5b | 5 | Live runners: Lighthouse, ZAP baseline, axe, k6 | 0028 | `integration/5b-live-runners.md` |
| 5c | 5 | Performance Center and live targets web (HOLD: paths) | none | `integration/5c-web-live.md` |
| 6a | 6 | Advisory modules 14, 17, 18 and readiness module 21 | 0029 | `integration/6a-advisory-modules.md` |
| 6b | 6 | PDF reports and Java/Go breadth rules | 0030 | `integration/6b-pdf-breadth.md` |
| 6c | 6 | Advisory and readiness web (HOLD: paths) | none | `integration/6c-web-advisory.md` |
| 7a | 7 | OIDC SSO, enforced MFA, custom roles | 0031 | `integration/7a-sso-rbac.md` |
| 7b | 7 | Tenant keys, BYOK, self-hosted LLM endpoints, residency | 0032 | `integration/7b-keys-byok-residency.md` |
| 7c | 7 | Billing, notifications, continuous monitoring | 0033 | `integration/7c-billing-notify-monitor.md` |
| 7d | 7 | Compliance evidence, status page, methodology, support access | 0034 | `integration/7d-compliance-public.md` |
| 7e | 7 | Enterprise settings web (HOLD: paths; skip compliance page) | none | `integration/7e-web-enterprise.md` |

Top-level folders: `apps/api` (modules, migrations), `apps/web` (pages, components, libs), `packages/shared` (21 new files), `workers/audit-worker`, `workers/sandbox-runner`, `workers/live-runner`, `rules/semgrep` and `rules/fix-templates`, `fixtures/injection-corpus`, `infra/sandbox`, `tools/ai-metrics`, `docs`.

Known blockers before anything merges cleanly: duplicate shared export `EVIDENCE_KINDS` (4b vs 7d), migration 0023 gap versus the CI contiguity check, one combined `WorkerScope` edit, four web libraries that call endpoints that do not exist, and the missing 4c patch-source adapter. All are described with decisions in `INTEGRATION-PLAN.md` section 2.

## Migration 0023 (reserved no-op)
`apps/api/db/migrations/0023_reserved_noop.sql` is a harmless `SELECT 1;` so migration numbering stays contiguous (CI checks this). See INTEGRATION-PLAN.md conflict C2.
