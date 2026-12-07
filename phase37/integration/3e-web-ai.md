# Integration note: 3e-web-ai (AI UI, labels, settings)

Staged under `phase37/apps/web/src/`. Nothing outside phase37 was touched. Tests written, not run.

## Shared barrel exports needed
`@audit/shared` must export (from 3a/3c staged files): `AiAnnotationDto`, `LlmPolicyTier`, `LlmPurpose`. Existing `MASK_FIXED` is also used. These are type imports except `MASK_FIXED`.

## Where to mount (edits to live files, not mine)
1. `apps/web/src/app/findings/[id]/page.tsx`: add after the `<Section id="evidence">` block and before `<Section id="severity">`:
   ```tsx
   import { AiAnnotationPanel } from "@/components/ai/AiAnnotationPanel";
   <AiAnnotationPanel
     findingId={f.id}
     deterministic={<><SeverityChip severity={f.severity} /><StatusChip status={f.status} hasEvidence={evidence !== null} /></>}
   />
   ```
   The panel renders its own `<section id="ai">`. It never reads or writes finding state.
2. Same page, Evidence section: read `file`, `startLine`, `endLine` from `useSearchParams()` and, when present and `file === f.filePath`, show them highlighted. AI evidence links point to `/findings/:id?file=..&startLine=..&endLine=..#evidence`. Until this is done the link still lands on the Evidence section showing the file and line.
3. Overview / audit result: mount `<AuditNarrativeCard auditId={latestFinishedAuditId} />` (from `@/components/ai/AuditNarrativeCard`) under the score tiles in the Overview page, and on `apps/web/src/app/audits/[id]/page.tsx` below the module results. Only mount when an audit id exists.
4. Sidebar / `ModuleTheme.ts` `MODULE_SUBLINKS.settings`: add `{ href: "/settings/ai", label: "AI settings" }`. Optional top-level link `/ai` ("AI assistant", uses the `settings` theme, so no new colour token).
5. `apps/web/src/middleware.ts`: confirm `/ai` and `/settings/ai` fall under the logged-in matcher like other app pages.

## Routes added
`/ai` (read-only status hub), `/settings/ai` (settings, usage). No route-order concerns.

## API endpoints the UI calls (relative to `/v1`, cookie session + CSRF on writes)
- `GET /org/ai-settings`, `PUT /org/ai-settings`, `GET /org/ai-usage` (3a)
- `GET /findings/:id/ai`, `POST /findings/:id/ai/explain` (3c)
- `GET /audits/:id/ai/narrative` (3c; 404 means "no narrative yet")
- `POST /findings/:id/ai/:annotationId/feedback` body `{ value: "helpful" | "not_helpful" }`: NOT in the briefs. 3c needs to add it, or the buttons show "could not be saved". Feedback must only store a rating and never touch finding state.
- All AI endpoints answer `503 { error: { code: "ai_disabled" } }` while `FEATURE_AI_ENABLED=false`; the UI then shows `AiDisabledNotice`.

## Response shapes assumed (confirm with 3a/3c, `lib/ai/types.ts`)
- `AiSettingsDto`: `featureEnabled, policyTier|null, standardTermsAcceptedAt|null, standardTermsVersion|null, availableTiers?, providerConfigured?, perAuditBudgetMicros, perOrgMonthlyBudgetMicros`.
- `PUT` body: `{ policyTier, acceptStandardTerms?: { version }, perAuditBudgetMicros, perOrgMonthlyBudgetMicros }`. The server must itself reject `standard` without `acceptStandardTerms.version` equal to the current version and must record who/when. The UI check is convenience only.
- `AiUsageDto`: `periodStart, periodEnd, callCount, cachedCount, blockedCount, inputTokens, outputTokens, costMicros, budgetMicros, byPurpose[{purpose,calls,costMicros}]`.
- Annotations: array or `{ annotations: [...] }`. Triage value is read from optional `triageSuggestion` ('likely_false_positive' | 'likely_real' | 'needs_review'); the fixed contract has no field for it, so 3c should add this name. Narrative: object or `{ narrative }`.
- Budgets are integer micro-dollars (USD). Budget field accepts up to 2 decimals.

## Behaviour guarantees in this UI
- `AiLabel` text fixed in code ("AI-generated suggestion, not a verdict"); the DTO `label` is ignored. `AiAnnotationView` renders it in every branch.
- Annotations with no evidence are hidden (summary not shown) with an explanation. Evidence shows file, line range, short hex hash, never snippet text. Unsafe paths (absolute, `..`, backslash, control chars) render as unlinked text.
- AI text: React text nodes only, control/bidi characters stripped, secret-shaped tokens masked client-side (last layer), capped at 4000 chars.
- Triage sits beside the engine's chips, with the statement that it never changes severity or status. No code here invalidates `["findings"]` queries or calls finding action endpoints.
- No mock data anywhere; empty, loading, error, disabled and no-narrative states are all real states.

## env vars
None added by this builder. Reads nothing new. (`FEATURE_AI_ENABLED` etc. are API-side; the web learns the state from the API.)

## npm deps
None new. Uses existing `@tanstack/react-query`, `next`, `react`, `vitest`.

## Runner / queue / worker / token scope / CI / MODULE_CHECKS
None for this builder. Vitest picks up `*.test.ts(x)` under `apps/web/src` already (existing tests use `renderToStaticMarkup`).

## Legally sensitive
- `lib/ai/tiers.ts` holds the Standard-tier acceptance wording (`STANDARD_TERMS_TEXT`) and tier descriptions of what leaves the platform. Counsel must review before AI is enabled. Changing the text requires bumping `STANDARD_TERMS_VERSION` so old acceptances stop counting.
- Copy states the platform "cannot verify what the provider does with" data under Standard. Do not soften without review. The zero-data-retention tier copy says the provider "should not keep it"; it does not promise it.

## Open questions
1. Does a code viewer route exist or is it planned? Evidence links currently target the finding page (item 2 above).
2. Narrative evidence refs carry no finding id, so narrative evidence renders as unlinked text ("location cannot be opened"). Options: 3c adds `findingId` to each narrative evidence ref, or links go through a finding picker.
3. Where do BYOK key and self-hosted endpoint get configured? No UI here (secret entry is out of this brief); the page only shows `providerConfigured === false` as a notice.
4. Role gating: PUT should be admin/owner only; the page relies on the API's 403 shown via `ErrorNotice`. Hide the form for non-admins if the session exposes a role.
