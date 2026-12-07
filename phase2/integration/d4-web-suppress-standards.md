# d4-web-suppress-standards (web: suppressions, standards, baseline, snapshot diff)

Copy `phase2/apps/web/src/...` to the same paths under `apps/web/src/`. New files only; no live file is overwritten.

## Files
- `app/security/standards/page.tsx` (rose Security theme), `app/findings/suppressions/page.tsx` (orange Findings theme).
- `lib/suppressions-api.ts` (all calls + hooks), `components/suppressions/*`: `helpers.ts` (+ `helpers.test.ts`), `DialogShell.tsx`, `SuppressionCreateDialog.tsx`, `ExpiryBadge.tsx`, `SuppressionsTable.tsx`, `BaselineDialog.tsx`, `SnapshotDiffSummary.tsx`, `StandardsCategoryList.tsx`.

## Placement of the two components (live files, edit after the test run)
1. `SnapshotDiffSummary` in `apps/web/src/app/projects/[id]/page.tsx`.
   - Import: `import { SnapshotDiffSummary } from "@/components/suppressions/SnapshotDiffSummary";`
   - Render directly under the "Latest accepted snapshot" section (the block with `aria-labelledby="snapshot-title"`), next to `{snap ? <SnapshotStack projectId={id} /> : null}`:
     `{snap ? <SnapshotDiffSummary projectId={id} headSnapshotId={snap.id} /> : null}`
   - `ProjectDto` has no previous snapshot id, so `baseSnapshotId` is omitted and the API (d3) must treat a missing `base` as "the upload before `head`". It must answer `{ available: false, reason }` when there is no earlier snapshot or no manifest (Phase 1 snapshots have none); the card then says it cannot compare, never "no changes".
2. `BaselineDialog` on the audit page `apps/web/src/app/audits/[id]/page.tsx` (not yet read-through by this part; place next to the findings list/summary of a finished audit).
   - Import: `import { BaselineDialog } from "@/components/suppressions/BaselineDialog";`
   - Add a button "Accept current findings as a starting point" (orange, 44px) that sets `baselineOpen` state; when true render
     `<BaselineDialog auditId={audit.id} findings={openFindings} onClose={() => setBaselineOpen(false)} />`.
   - `openFindings` MUST be ALL open findings of that audit as `{ id, title, severity, filePath, line }` (the API applies to every open finding of the audit; the dialog shows the list the user agrees to and caps display at 50 with a count). Use `useAuditFindings(auditId)` from `lib/security-api.ts` and filter to open status if that DTO carries status; if it does not, fetch `GET /v1/findings?projectId=...&status=open` and filter by audit. Show the button only for finished audits.

## Hub edits (live files)
- Sidebar/menu: under Findings add a link "Suppressions" -> `/findings/suppressions`; under Security Center add "Standards" -> `/security/standards`. `SecurityTabs` has no Standards tab (it is not a module domain); link it from the `/security` hub page or the Sidebar.
- Route order: `/findings/suppressions` is a static segment next to `/findings/[id]`; Next resolves static first, no change needed.
- Optional: a "Hide this finding" action on the finding detail page can render `<SuppressionCreateDialog projectId=... scope="finding" fingerprint=... onClose=... />`. `FindingDetailDto` does NOT expose the fingerprint today; d3 would have to add `fingerprint` to it. Not done here; the dialog supports it and is tested via `buildCreateBody`.

## Hard dependencies on other parts
- `@audit/shared` must export type `SuppressionDto` (contract 6). Nothing else is imported from shared (types only; no runtime import).
- API owner d3, ASSUMED envelopes (change only `lib/suppressions-api.ts` if different):
  - `GET /v1/suppressions?projectId=` -> `{ suppressions: SuppressionDto[] }`
  - `POST /v1/suppressions` body `{ projectId, scope, fingerprint? | ruleId + pathGlob, reason, expiresAt? }` (only the fields of the chosen scope are sent) -> `SuppressionDto`
  - `DELETE /v1/suppressions/:id` -> 204; semantics "end now" (expires_at to now; migration 0019 has no DELETE grant), the row stays listed as expired.
  - `POST /v1/findings-baseline` body `{ auditId, reason }` -> `{ applied: number }`
  - `GET /v1/security/standards?standard=owasp_top10_2021|owasp_api_top10_2023&projectId=` -> `{ standard, projectId, asOf: string|null, categories: {id,name,assessment:'assessed'|'not_assessed',findingCount,reason|null}[], disclaimer }`; `asOf: null` means no finished audit (page shows an empty state).
  - `GET /v1/projects/:id/snapshot-diff?head=&base?=` -> `{ available: true, added[], removed[], changed[], unchangedCount } | { available: false, reason }`
- Page `useProjects` / `ErrorNotice` / `EmptyState` / `PageHeader` / `WhatIsThisPage` / `findings/detail.ts#expiryToIso` are live Phase 1 files read and relied on.

## Other
- No env vars, npm dependencies, runner/queue registrations, worker-token scopes, CI jobs, main.ts changes, Tailwind tokens (uses existing `findings-orange`, `security-rose`, `projects-teal`, `performance-amber`).
- Tests (written, not run): `components/suppressions/helpers.test.ts` (vitest, pure).

## Behaviour notes
- Standards: fixed disclaimer text is always on the page (not only from the API); assessed with zero findings reads "No issues found in assessed scope"; not assessed uses a dashed chip with icon + text; words passed / secure / compliant are never used (asserted in test).
- Suppression dialogs: reason min 10 / max 2000, path glob grammar (`*`, `**` only, no `..`, max 200, relative) and mandatory end date for rule-in-path are pre-validated for friendlier messages; API/DB remain authoritative. No "extend" action (the DB trigger forbids it); the dialog says create a new one.
- Fingerprints are shown truncated to 12 chars. All repo-derived or user-typed text is rendered as React text nodes only.
- No inline styles (CSP check in `no-inline-styles.test.ts`).
