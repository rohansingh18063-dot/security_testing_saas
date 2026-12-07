# Gitleaks scanner (module 06, Secrets)

Looks for hard-coded credentials in the uploaded files. Image: `audit-scanner-gitleaks:local`.

## No secret value is ever kept

Four layers, each independent of the others:

1. **Scanner**: gitleaks runs with `--redact=100`, so `Secret` and `Match` in `/out/gitleaks.json` are `REDACTED`. The worker never sees a value. The adapter (`src/adapter.ts`) also never reads `Secret`, `Match`, `Line`, `Description` or `Fingerprint`, and returns no `raw` field.
2. **Shared validator**: `FindingsIngestRequestSchema` in `@audit/shared` rejects module 06 evidence that is not the fixed mask.
3. **Database**: the `audit_findings_secret_masked` CHECK constraint rejects unmasked evidence.
4. **API and web**: the mapper and the UI re-check and show only the fixed mask.

The stored evidence is the rule's public prefix (for example `AKIA`, never taken from the value) plus 12 asterisks, regardless of the secret's length.

## Git history is not assessed for ZIP uploads

The ZIP pipeline excludes `.git/`, so secrets that were committed and later deleted cannot be found. The check "Secrets in git history" is therefore recorded as `not_assessed` with reason code `no_git_history_in_upload`, and the product says: "ZIP uploads do not include git history; connect a GitHub repository (Phase 2) to check it". "No issues found" means "none in the assessed files".

## Sandbox

Read-only workspace mount, no network, never executes scanned code (see `scripts/run-scanner.sh`).

## Config

`gitleaks.toml` extends the default rules and only allowlists documented placeholder words. `fixtures/` is deliberately not allowlisted. Calibrate in Sprint 8 with `tools/accuracy-harness`.

## Build and run

```
scripts/build-scanner-images.sh          # or scripts/build-scanner-images.ps1
scripts/run-scanner.sh gitleaks <target-dir> <output-dir>
```

Flag spellings are unverified against the pinned gitleaks version; see the comments in the Dockerfile.
