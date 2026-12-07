# Phase 3-7 Docker part, retry (2026-12-02)

Docker Desktop 29.9.2 (Linux VM, WSL2 kernel 6.18). Only `audit-*` images and containers were created or removed. No `synora-*` container or host port 5432/6379 was touched. No real or loopback target was scanned, no credentials used, Mode B stays default OFF. Nothing committed.

## 1. Images (all five built, exit 0)
Command (the script binds only ONE name per call, so loop it):
`powershell -NoProfile -File scripts\build-scanner-images.ps1 <name>` for name in sandbox, live-lighthouse, live-zap, live-axe, live-k6.
Probe image (for the harness): `docker build --target probe -t audit-sandbox-probe:local -f infra/sandbox/image/Dockerfile .`

| Image | Base (tag exists, pulled) | Size | Runtime user |
|---|---|---|---|
| audit-sandbox-run:local | node:20.18.1-bookworm-slim | 451 MB | 65532 |
| audit-sandbox-probe:local | same + probes | 452 MB | 65532 |
| audit-live-lighthouse:local | node:20-bookworm-slim, lighthouse 12.0.0 | 1.4 GB | 65532 (runner) |
| audit-live-zap:local | ghcr.io/zaproxy/zaproxy:stable (floating tag, still TODO pin digest) | 3.49 GB | 1000 (zap) |
| audit-live-axe:local | mcr.microsoft.com/playwright:v1.49.0-jammy | 3.35 GB | 1000 (pwuser) |
| audit-live-k6:local | grafana/k6:0.55.0 (k6 v0.55.0, go1.23.3) | 108 MB | 12345 (k6) |

No base tag was wrong, nothing had to be changed. Removed a stale duplicate tag `audit-live-playwright-axe:local` (same image as audit-live-axe).
CLI flags verified with `--help` inside the images (`docker run --rm --entrypoint sh ...`):
- lighthouse: --only-categories, --throttling-method (provided), --form-factor, --output json, --output-path, --chrome-flags, --max-wait-for-load, --quiet all exist.
- zap-baseline.py: -t -J -m -I -z exist; -a -j -c -u -d deliberately absent from our argv. Fixed a wrong comment (-j is the modern spider, not AJAX).
- k6 run: --quiet and --no-color exist.
Not verified: the `-config start.checkForUpdates=false` key and Lighthouse's handling of the quoted host-resolver-rules inside --chrome-flags need a real run against a target (not allowed here). Lighthouse help says chrome-flags are space-delimited, so the quoted value remains a real risk to test later against our own approved target.

## 2. Sandbox escape harness (written suite, 16 probes, own probe image, network none, no customer code, no fixtures mounted)
Command: `cd workers/sandbox-runner; MSYS_NO_PATHCONV=1 SANDBOX_SECCOMP_PROFILE=C:/saas_TESTING/infra/sandbox/seccomp-sandbox.json npx tsx src/escape/cli.ts --runtime docker --report docs/test-run/phase37-escape-report-docker-desktop.md`
First attempt (pnpm run) was INCONCLUSIVE for all probes only because the relative seccomp path does not resolve from the package folder (docker: "opening seccomp profile failed"); not a hardening defect. With an absolute path: Overall PASS, 16/16 PASS, 0 ESCAPED, 0 INCONCLUSIVE, 0 leftover containers (14-cpu-spin killed at 30s, 15-output-flood truncated at 349706 bytes). Spot check of probes 01, 07, 08, 10 run by hand: every line BLOCKED (no egress, no socket, /proc/sys and cgroup not writable, all caps empty, unshare/mount/chroot/mknod/bpf/ptrace/io_uring refused). No recipe fix was needed.
Also: `npx vitest run` in workers/sandbox-runner 59/59, workers/live-runner 27/27.
LIMITS: this does NOT replace the independent G4 pen-test. Docker Desktop is a WSL2 Linux VM with its own kernel and default runtime (runc, no gVisor, no AppArmor profile loaded), so it differs from the production Linux host (runsc, AppArmor, dedicated hosts). The G4 gate stays closed.

## 3. Live runners (no scan of any target)
- Containers started with `--network none` and no env: lighthouse "refused: bad TARGET_ORIGIN" (exit 2), zap same, axe "refused: bad target environment", k6 script exception "refused: bad TARGET_ORIGIN". zap with TARGET_ORIGIN=file:///etc/passwd refused.
- Note: the in-container regex accepts 127.0.0.1; blocking loopback/private IPs is the host-side 5a guard (unit-tested), not the entrypoint. The images must never be run directly against a target.
- Parsers on fixture outputs: workers/live-runner vitest 27/27 (parsers 20, crawl policy 7).

## 4. Semgrep rule tests
Command: `MSYS_NO_PATHCONV=1 bash scripts/test-semgrep-rules.sh` (image audit-scanner-semgrep:local, network none, read-only). Exit 0.
Counts (all pass): all rules 61/61, api-routes 40/40, auth 15/15, errors 9/9, reliability 10/10, ai-security 14/14, test-audit 9/9, breadth/java 10/10, breadth/go 7/7 = 175/175; `--validate --strict` passed for each new folder. rules/fix-templates are JSON, not semgrep: `npx jest fix-templates` in apps/api 29/29.
No rule defect found, no test changed.
Run on fixtures (`semgrep scan` with the six Phase 3-7 rule folders, tests excluded, fixtures/*, 0 engine errors): vuln-express-shop 1 (auth-route-no-middleware, admin.js POST /discount), vuln-flask-notes 1 (flask-route-no-login), vuln-next-blog 2 (fetch-no-timeout), safe-express-shop 1, safe-flask-notes 1, safe-next-blog 3 (all fetch-no-timeout). The fixtures' ground-truth lists only Phase 1 categories (secrets, injection etc.), so there is no expected-hit list for these rules. The hits on the safe-* apps are true observations (unauthenticated POST routes, fetch without timeout), not rule defects, but they mean the safe fixtures are not "safe" for the auth and reliability categories; do not use them as a false-positive baseline for those rules without adding ground truth.
