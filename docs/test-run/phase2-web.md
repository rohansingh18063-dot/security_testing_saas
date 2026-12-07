# Phase 2 web test (apps/web)

Commands (all in apps/web unless noted) and results:
- `pnpm typecheck`: first run 1 error (QualityReport.tsx:93, `cyclesState.outcome` on unnarrowed CheckState). Fixed; now 0 errors.
- `pnpm lint`: first run 2 errors (MermaidDiagram.tsx:135 jsx-a11y click handlers on div). Fixed with a scoped eslint-disable with justification (click is a mouse convenience; same data in the "Show as list" table; element is focusable). Now 0 errors, 9 warnings (react-hooks/exhaustive-deps on `list ||`, 1 unused eslint-disable in svg-sanitize.ts:170).
- `pnpm test` (vitest): 30 files, 333 tests passed, 0 failed (Phase 1 baseline 210 preserved). Includes svg-sanitize tests and no-inline-styles test.
- `node scripts/check-no-inline-styles.mjs`: OK.
- `pnpm --filter @audit/web build` (next build): success, 40 static/dynamic pages incl. /projects/new/github, /architecture, /quality, /security/api, /security/database, /security/standards, /findings/suppressions, /integrations. Middleware 34.7 kB. First attempt after fixes passed (no build errors on client/server boundaries or params typing).

CSP static check (src/middleware.ts): script-src 'self' nonce 'strict-dynamic' (+ 'unsafe-eval' only when isDev); style-src 'self' nonce; img-src 'self' data:. No unsafe-inline anywhere, no unsafe-eval in production. Mermaid uses securityLevel 'strict' and output goes through svg-sanitize before innerHTML. Real-browser console check with Mermaid not done (server not started; port 3000 reserved for e2e agent).

Fixes: QualityReport.tsx (narrowing), MermaidDiagram.tsx (eslint directive). No contract changes.
Needs for owner/e2e: real-browser CSP console check of the Mermaid page; optional cleanup of the 9 hook warnings.
