# apps/web test run

Commands (all in apps/web unless noted) and results:
- `pnpm typecheck`: PASS (after fix 1).
- `pnpm lint`: PASS, 0 errors, 6 warnings (react-hooks/exhaustive-deps "list" not memoised; left as is).
- `pnpm test` (vitest): PASS, 24 files, 210 tests (incl. new no-inline-styles test).
- `pnpm --filter @audit/web build` (next build): PASS, 37 routes + middleware.
- `node scripts/check-no-inline-styles.mjs`: OK.

Fixes:
1. history-helpers.ts / history-helpers.test.ts: cast moduleCounts via `unknown`. Root cause is a defect in packages/shared (not edited): dist/index.d.ts declares AuditSummaryDto.moduleCounts as `z.ZodType<Record<...>>` instead of the Record (declaration emit of the `as z.ZodType<...>` cast in packages/shared/src/audit-api.ts:67). Src typechecks fine; consumers of the built d.ts see the wrong type. Owner of shared should give moduleCounts a clean type (e.g. z.custom or explicit type for AuditSummaryDto).
2. Lint errors: unescaped apostrophes (findings/[id]/page.tsx, ModuleMatrix.tsx, DeleteSourceBlock.tsx); eslint-disable with reason for focus-trap keydown on backdrop (CancelDialog, ActionDialog), intentional autoFocus on MFA challenge, nested-input label false positive (ModulesStep); removed unused disable in safe-next-path.ts.
3. CSP inline-style item: AuditProgress ProgressBar and UploadPanel now use native `<progress value max>` styled with Tailwind pseudo-element variants (no style attributes). Labels/aria kept (aria-label, aria-valuetext; visible text unchanged).
4. Added scripts/check-no-inline-styles.mjs (fails on `style={` in apps/web/src) and apps/web/src/no-inline-styles.test.ts that runs it.

Not verified: browser rendering of the <progress> styling (webkit/moz), runtime CSP behaviour with `next start`.
