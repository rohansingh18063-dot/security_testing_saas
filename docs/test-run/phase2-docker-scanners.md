# Phase 2 Docker scanners (quality, gitleaks git mode, github clone, api-routes rules)

## Builds (docker build, PowerShell; scripts/build-scanner-images.sh breaks under Git Bash path conversion, use MSYS_NO_PATHCONV=1 or the .ps1)
- Base tags verified to exist: node:20.18.1-alpine3.20, debian:bookworm-20241202-slim, alpine:3.20.3, ghcr.io/gitleaks/gitleaks:v8.21.2. npm: dependency-cruiser 16.8.0, madge 8.0.0, typescript 5.6.3 exist. No tag had to be replaced.
- Built OK: audit-scanner-quality:local, audit-scanner-gitleaks-git:local, audit-github-clone:local.
- Flags verified with --help in the images: depcruise `--config --output-type` (and `--ts-config` accepted at run time, not shown in help); madge `--json --circular --orphans --extensions --exclude --ts-config --no-spinner`; `gitleaks git` with `--log-opts --config --report-format --report-path --redact[=100] --no-banner --exit-code`; git 2.45.4 (gitleaks-git), git 2.39.5 (clone).

## Quality scanner (hardened: --network none, --read-only, tmpfs /tmp, cap-drop ALL, uid 65532)
- Ran on vuln-express-shop, vuln-next-blog, vuln-flask-notes, safe-express-shop: exit 0, quality.json and architecture.json written, all tool statuses ok.
- A throwaway cyclic TS project (cycle a<->b, 1142-line file, complexity-121 function, a hostile .madgerc) gave: depcruise cycle, madge cycle, large file, complex function; .madgerc ignored. Adapters parseQualityDocument and parseArchitecture parse all 5 real outputs with no mismatch (temp test, removed). No adapter edit needed.
- workers/scanners vitest: see run at end of this file.

## Semgrep api-routes rules (`semgrep --test`, scripts/test-semgrep-rules.ps1 rc=0)
- First run failed. Real defects fixed in rules: (1) `import ... from $PKG` (express.yml) and `from flask|fastapi import ...` (flask.yml) are invalid patterns (parse error, rule silently dead); (2) metavariable-regex auth regexes are start-anchored by semgrep so `get_current_user` etc never matched, now `(?i).*(...)` (express, fastapi x2, fastify, flask). Tests: flask.py and nestjs.ts annotations updated because semgrep reports a decorated function from its first decorator line (rules unchanged for that).
- Result: api-routes 40/40 pass (was 38/40 after rule fixes, crash before); whole rules dir 61/61 pass.
- Fixture extraction: semgrep api-routes config on 6 fixtures piped through parseApiRoutes, compared with rules/semgrep/tests/api-routes/fixture-routes.json: all 6 fixtures 0 missing, 0 extra (express 8 and 5, flask 7 and 7, next 5 and 5 routes; mounts resolved, unresolvedMounts 0). Auth heuristic: only safe-next-blog's DELETE shows middleware_detected; safe-express and safe-flask show none_detected on all routes (worth a look by the owner of the auth heuristic; not a test failure).

## Git history scan
- Throwaway repo in the session scratchpad (outside the project): commit 1 adds a fake AKIA key and a fake secret, commit 2 removes them; bundle made; scan container run with --network none --read-only etc.
- Result: git-status {"status":"ok","commitCount":2}, 2 findings (aws-access-token, audit-hardcoded-credential-literal), Secret and Match "REDACTED". grep of ALL output files for the fake key, the fake secret and a fragment: 0 matches.
- Negative: junk bundle -> bundle_invalid; no bundle -> no_bundle.
- Fix: scan-git.sh fail() left /out/repo behind on error; now removed.

## Clone container
- No test override exists in clone.sh (https only), so the production script was tested for what is possible offline: bad CLONE_REPO/CLONE_SHA/http base URL -> bad_input; real https with no network and a bogus token -> fetch_failed; user 65532, label ok.
- Functional test of the rest of the script: a copy of clone.sh with only the https check and GIT_ALLOW_PROTOCOL changed to file, run in the image against a local bare repo (copied to tmpfs because of git safe.directory on the bind mount, a test artifact only): status ok, history ok, commitCount 2, tree/config.py correct, history.bundle verifies, the fake token string appears in no output file. The bundle was then fed to the gitleaks-git container: ok, 2 findings, 0 secret matches. Fetch-by-SHA, read-tree, checkout-index, bundle all work (these were marked UNVERIFIED).
- Not tested: real github.com (no credentials, by rule).

## Remaining / for the owner
- Base images still not pinned by digest. The quality image installs with `npm install`, no lockfile yet (generate package-lock.json and switch to `npm ci`).
- scripts/build-scanner-images.sh fails under Git Bash on Windows (path conversion); use the .ps1 or MSYS_NO_PATHCONV=1.
- Not run: the audit-worker runners that call these images (secrets-history.ts parsing of the real report was not checked here).
