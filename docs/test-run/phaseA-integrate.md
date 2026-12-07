# Phase A integrator progress
- (1) A2 wiring done: appsec.ts posts only moduleId 01; secrets.ts runs semgrep after gitleaks (best effort, summary semgrepSecretsAssessed + skip reason) and merges with mergeSecretFindings; semgrep-only findings post under scanner semgrep (ingest stores body.scanner per row), masked, no raw. +4 tests secrets/appsec. audit-worker 890 passed, 4 skipped; tsc clean.
- (4) done early (before 2/3): infra.ts reports compose and ci as not_assessed (reasonCode engine_unsupported_kinds); +4 tests.
- (2) done: schema gains top-level split, per-issue language, language enum widened (java, go, ruby, php, csharp, rust + dockerfile, compose, kubernetes, terraform, github-actions); 30 infra fixtures' language corrected; validate-fixtures.mjs documents a skip list (injection-corpus, secrets-corpus, infra-meta); passes 36 fixtures.
- (3) done: no fixtures/*;C junk dirs present (already removed by A1), nothing to delete.
