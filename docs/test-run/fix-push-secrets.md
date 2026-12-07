# fix-push-secrets (GitHub push protection)

- Scanned working tree (excl. node_modules/.git/.next/dist) for sk_/rk_live_, xox*, AKIA, ghp_/github_pat_, AIza, SG., PEM headers, Twilio AC.
- Changed (11 files + 2 phase37 staging copies): scripts/e2e-smoke*.mjs (3), fixtures vuln-flask-notes/config.py + ground-truth, vuln-next-blog route.ts + ground-truth, safe-next-blog auth.test.ts, MaskedValue.test.tsx, redaction-outbound.test.ts (+phase37 copy), payload-builder.spec.ts (+phase37 copy).
- Scripts: literals now built at runtime ('sk_' + 'live_...'); flask fixture key is now 'pay-live-FAKEFAKEFAKEFAKE0000' (not a vendor shape), FAKE_SECRETS lists updated to match.
- Fixtures: vuln values keep the same file/line; still detected by our gitleaks.toml rule audit-hardcoded-credential-literal (verified with local gitleaks: flask config.py:6, next-blog route.ts:6). safe-next-blog: 0 findings.
- Not used: .github/secret_scanning.yml (uncertain it is honoured by push protection, and may need to exist on the default branch first).
- Checks: node --check x3 ok; validate-fixtures 6/6; audit-worker vitest 433 passed; MaskedValue 13 passed; payload-builder jest 24 passed.

## Still matches generic patterns (judged not blocked: no checksum/pairing/length)
- AKIAIOSFODNN7EXAMPLE, AKIAFAKE..., AKIAABCDEFGHIJKLMNOP in many tests/fixtures (no secret key paired; AWS doc example).
- ghp_FAKE... values (GitHub validates token checksum; fake ones not matched).
- Fake PEM headers (-----BEGIN RSA PRIVATE KEY----- with FAKE/short bodies) in specs.
- vuln-express-shop src/db.js and notify.js (AKIA, ghp_) kept: needed as detectable secrets.
- Remaining sk_live_/xoxb- literals with >=10-char body: 0.
