# p10 accuracy baselines
Commands: scripts/accuracy-secrets.ps1, accuracy-deps.ps1, accuracy-appsec.ps1 (each over 6 fixtures), scripts/test-semgrep-rules.ps1 (21/21 pass), scripts/build-scanner-images.ps1 gitleaks, harness `pnpm exec vitest run` (51 pass) and tsc clean.
Results and fixes: see docs/accuracy/phase1-baseline-summary.md and docs/test-run/CONTRACT-CHANGES.md.
Flake: `pnpm exec tsx` occasionally reports "Command tsx not found" during a run (seen while other agents ran pnpm install); reports were still produced, re-run if a report looks stale.
Needs owner: fix api-routes semgrep rule parse errors; adapter should route CWE-798 semgrep findings to module 06; run the module 13 baseline.
