# Copy fix prompt button run log (2026-12-07)

Progress:
1. cd apps/web && npx tsc --noEmit: exit 0, no errors.
2. npx vitest run src/lib/findings: 1 file, 11 tests passed. Whole web suite: 51 files, 720 tests passed (baseline 709 + 11), 0 failed.
3. node scripts/check-no-inline-styles.mjs: OK.
4. npx eslint . (apps/web): 0 errors, 18 warnings (all pre-existing unused-directive style warnings; none in the new files).

Notes: /fixes redirects to /remediation, which lists patches and has no finding data, so the single button is on /findings/[id] and the bulk "Copy all shown (max 10)" is on /findings. The finding DTO has no code snippet field, so evidence is only the package line (dependency findings); otherwise the prompt says evidence not available.
