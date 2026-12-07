# Integration log: web navigation, hub, links, accessibility sweep

## Changed
- `apps/web/src/components/ModuleTheme.ts`: added `OVERVIEW_EXTRA_ROUTES` (/coverage, /risk-trends); `matchModule` now maps them to Overview. `MODULES` unchanged (unique-href test still holds).
- `apps/web/src/components/Sidebar.tsx`: Coverage and Risk and trends sub-links under Overview (b4 note), with aria-current.
- `apps/web/src/components/security/SecurityTabs.tsx` (not on my list, but c5 note required it and nobody else owns it): Application code -> /security/appsec, Infrastructure -> /security/infrastructure; `current` type extended.
- `apps/web/src/components/security/modules/ModuleResultsPage.tsx`: passes its own `current` (appsec or infrastructure) to SecurityTabs.
- `apps/web/src/components/security/modules/ModuleHubCard.tsx` (new): live hub summary from `useSecurityAppsec` / `useSecurityInfrastructure` (both exist). Only projects with a passed or failed check count as assessed.
- `apps/web/src/app/security/page.tsx`: two new cards plus intro text.
- `apps/web/src/components/upload/RejectionCard.tsx`: removed link to non-existent `/docs-placeholder`; replaced with plain text.

## Verified, no change
- All static hrefs, router.push/replace targets exist as page.tsx (incl. /history, /history/compare, /reports, /reports/[id], /findings, /findings/[id], /coverage, /risk-trends, /settings/security, /security/appsec, /security/infrastructure, /projects/[id]/tech). Login second step is `components/auth/mfa/MfaChallengeForm`. SettingsNav default export is imported correctly by settings/security; other settings pages use SettingsFrame.
- GoDeeper and fixLinkForReason targets all exist.
- apps/web/package.json: every third-party import (next, react, react-dom, @tanstack/react-query, @audit/shared, vitest) is declared. No change. next.config.mjs: no change (CSP is in middleware).
- `@audit/shared` index already exports standards, checks, scores, overview-api, security-modules-api.
- Accessibility: no dangerouslySetInnerHTML; no clickable divs; dialogs (ActionDialog, CancelDialog) have role/aria-modal, focus trap, restore focus; inputs labelled; loading states use role=status; evidence rendered only via MaskedValue (tech inventory evidence is file paths). No contrast violations found by grep.

## Open
- Not run: typecheck, lint, tests (build-only rule). `ModuleTheme.test.ts` has no case for the new aliases.
- No docs page exists; if one is added, restore a "Why do we check this?" link in RejectionCard.
- Per-page `ModuleResultsPage` slug "infra" is relied on to choose the Infrastructure tab.
