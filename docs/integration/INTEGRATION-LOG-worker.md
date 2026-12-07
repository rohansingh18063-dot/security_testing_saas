# Integration log: worker hub files

## Changed
- runners/index.ts: registered appsecRunner ('01') and infraRunner ('13'); fallback unchanged.
- config.ts: SCANNER_IMAGE_SEMGREP (audit-scanner-semgrep:local) and RULES_DIR (./rules/semgrep) added to EnvSchema and ScannerEnvSchema. Note appsec.ts still reads them straight from process.env (same defaults), so behaviour is identical.
- README.md: AppSec/Infra section, honesty line updated.

## Verified
- Runner flags: container.ts mirrors run-scanner.sh (network none, read-only, cap-drop ALL, no-new-privileges, pids 256, 1g, 1 cpu, user 65532); it is stricter (tmpfs noexec). Rules are mounted via extraMounts, which container.ts always adds with `readonly`.
- infra passes command ['config']; scan.sh has a config mode writing /out/trivy-config.json. trivyConfigAdapter is exported and registered ('trivy-config') in workers/scanners/src/index.ts, no edit needed.
- appsec/infra/secrets/dependencies post findings before returning completed; the only log() calls log counts, ids, durations.
- build-scanner-images.sh/.ps1 already default to gitleaks trivy semgrep and tag audit-scanner-<name>:local. No change.

## Open
- Deletion worker NOT registered: no processDeleteSource exists on disk (only DELETION_QUEUE in packages/shared and the API producer). The worker-deletion part is missing; main.ts, package.json unchanged. Needs: job reading GET internal/deletions/:id/spec, deleting S3 keys (uploads, workspaces), POST result with x-worker-token.
- .env.example: c3 asks for SCANNER_IMAGE_SEMGREP and RULES_DIR; not in my ownership, not edited.
- IMPLEMENTED_MODULES must include '01' and '13' (shared owner), else the plan will not schedule them.
- Trivy image must be rebuilt (scan.sh config mode); offline checks bundle and --skip-check-update are unverified (d1 README).
- Unverified: semgrep JSON 'errors' field, report file readability on Linux hosts (uid 65532).
