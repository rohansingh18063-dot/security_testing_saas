# Phase A / A3 secrets corpus: progress

- Corpus built: fixtures/secrets-corpus/{manifest.json,build-manifest.mjs,synthesize.mjs,run-corpus.mjs}. 163 cases (95 positive, 68 negative), 114 dev / 49 holdout. Manifest holds recipes only; no provider token literal is committed.
- Baseline (config before A3): dev recall 61/68, holdout 24/27, 1 dev FP. Dev gaps: unquoted .env password, https URL userinfo password.
- Config change (dev-driven): added rules audit-env-unquoted-credential and audit-url-userinfo-password to gitleaks.toml. Re-measured: dev TP 61 -> 63; holdout unchanged (24/27), so holdout was not tuned against.
- Not fixed on purpose: split/concatenated/base64-wrapped positives (8 misses, 5 dev + 3 holdout) are outside what a regex scanner can match; empty private-key block flagged (1 dev FP, contrived, not allowlisted).
- Report: docs/accuracy/secrets-baseline.md (corpus block regenerated; previous fixture-level section kept below it, not regenerated). Wilson CIs computed locally in run-corpus.mjs. Re-run: node fixtures/secrets-corpus/run-corpus.mjs --write-report (needs Docker image audit-scanner-gitleaks:local).
