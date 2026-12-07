# Phase 2 merge and test summary (2026-12-01)

Phase 2 (staged in `phase2/`, 248 files; 221 copied to their live paths, byte-identical) is merged into the live repo, wired and tested. Nothing is committed. Detail per area is in the linked reports.

| Area | Commands | Result | Remaining issues | Report |
|---|---|---|---|---|
| Merge | `cp -p` plus `cmp` of each file | 221 files copied, 0 differences; 2 expected collisions (integrations and architecture page stubs replaced) | README-phase2 merge into tests/tenant-isolation/README.md not done | phase2-m1-copy.md |
| Install, shared, detector | `pnpm install`; shared and detector build, typecheck, vitest | OK; shared 633/633, detector 27/27 | one wrong test fixed (hostile label test) | phase2-base.md |
| Wiring | edits to shared barrel, app module, worker registrations, CI, docs | verified by the runs below | `.env.example` names; ProjectDto fields (commitSha, branch, autoSync) missing, so the web SyncPanel shows null | phase2-wire-*.md |
| Database | `pnpm --filter @audit/api migrate` twice; `npx vitest run` in tests/tenant-isolation | 0016-0020 apply, rerun is a no-op; isolation 955/955 (17 files, was 814) | no defect; `github_webhook_purge` callable by any tenant session (limited to old rows) | phase2-db.md |
| API | `npx tsc --noEmit`; `npx jest` in apps/api | tsc clean; 71/71 suites, 806/806 tests | fixes: missing import, async getInstallation, 2 wrong specs; real DB statements were only PREPAREd in that step | phase2-api-core.md, phase2-api-github.md |
| Web | `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm --filter @audit/web build`, `check-no-inline-styles.mjs` | 0 type errors; lint 0 errors (9 warnings); 333/333 tests; 40 routes build | no real-browser run (Mermaid and CSP console); 2 small source fixes | phase2-web.md |
| Worker and scanners | `pnpm typecheck`, `pnpm test` in audit-worker, scanners, accuracy-harness | audit-worker 427 (+4 skipped), scanners 133, harness 51; typecheck clean | 3 real defects fixed (db/text.ts unterminated string, readonly param, repo regex accepted `..`); incremental scans not wired | phase2-worker-scanners.md |
| Docker scanners | docker build of 3 images; `scripts/test-semgrep-rules.ps1`; hardened runs | images build; api-routes 40/40, all rules 61/61; 6 fixtures 0 missing 0 extra; history scan finds deleted secret, 0 secret text in output | rule defects fixed (invalid patterns, anchored regexes); images not pinned by digest; quality image has no lockfile; `build-scanner-images.sh` breaks under Git Bash; clone against github.com untested | phase2-docker-scanners.md |
| End to end | `node scripts/e2e-smoke-phase2.mjs`; `node scripts/e2e-smoke.mjs` | 201/201 and 85/85 | 1 product defect fixed (suppression expire status); real GitHub, clicked web pages, GitHub ingest worker, incremental scans not exercised | phase2-e2e.md |
| CI | YAML parsed only | not run on GitHub | `pnpm install --frozen-lockfile` needs the lockfile that now includes mermaid | phase2-wire-ci-docs.md |

## Could not be tested
Real GitHub App flow (install, revoke, real webhook payloads, rate limits); clone against github.com; egress allow-list (Docker Desktop cannot enforce github.com:443 only, and the clone token is visible in `docker inspect`); Linux; a real browser; CI on GitHub.

## Blocked or not built
GitHub Action gate (EU Cyber Resilience Act question); incremental scans (endpoint and equivalence test); installation ownership proof; deletion of the history bundle and manifest objects (privacy-critical); ProjectDto fields.

## Contract changes
See docs/test-run/CONTRACT-CHANGES.md (lines starting phase2: migration 0020, 503 github_not_configured, 15 MB internal ingest bodies, suppression expire, api-routes rule fixes, scan-git.sh).

## Verdict
Phase 2 runs and passes everything that can run locally (about 3,300 unit and isolation tests plus 286 end-to-end checks). It is not accepted: see docs/phase2-acceptance.md.
