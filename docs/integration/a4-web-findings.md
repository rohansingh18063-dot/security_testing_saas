# a4-web-findings: integration notes

Part: Findings screens (`/findings`, `/findings/[id]`). Web only.

## Shared files to re-export
- Nothing owned here. This part only imports TYPES from `@audit/shared` that workstream A (shared-findings-engine) must re-export from `packages/shared/src/index.ts`: `FindingSummaryDto`, `FindingDetailDto`, `FindingListResponse`, `FindingEventDto`. Runtime import used: `getModuleInfo` (already exported).
- `findings-engine-api.ts` also needs `SeverityBasis` inside `FindingDetailDto.severityBasis`; the UI reads it structurally (any shape fails soft).

## Nest modules, env vars, npm deps, CI, runners
- None.

## Web menu / hub links
- Sidebar already links `/findings`. No change.

## Contract assumptions the API owner (api-findings-engine) must match
- `GET /v1/findings` accepts `projectId, moduleId, severity, status, standard, q, limit, offset`; `standard` is matched against the full label, e.g. `A03:2021 Injection` (list in `components/findings/filters.ts` `OWASP_STANDARDS`; keep it in step with shared `OWASP_LABELS`). Response `{ findings, total }`.
- `GET /v1/findings/export.csv` takes the same filters (no limit/offset sent) and returns CSV; the UI saves it as `findings.csv`.
- `POST /v1/findings/:id/actions/:action` body `{ justification?, expiresAt? }`; `expiresAt` is an ISO timestamp (only sent for `accept_risk`). Response body is ignored; the UI refetches.
- `POST /v1/findings/bulk-acknowledge` body `{ ids }` (page size is 50, so at most 50 ids). Response body ignored.
- Event types the timeline labels: `detected, seen, acknowledge(d), accept_risk / risk_accepted, false_positive, reopen(ed), verified`. Unknown types render as a humanised raw type. A `verified` event payload is read for `auditId, scanner, scannerVersion`.
- "Verified resolved" is shown only when a `verified` event exists in `events`; otherwise the chip reads "Resolved (no evidence recorded)". The list table cannot check this (rows carry no events) and relies on the API setting that status only with evidence.
- Module 06 detail never shows evidence text; the fixed mask is rendered via `MaskedValue`.
- Filter module options are fixed to `01, 05, 06, 13` (`FINDING_MODULE_IDS`).

## Tests (written, not run)
- `components/findings/filters.test.ts` (filters-to-query, saved-view parsing), `components/findings/detail.test.ts` (actions, justification, severity basis text, verification evidence). Vitest in `apps/web` picks up `*.test.ts`.

## Notes
- Saved views live in `localStorage` key `audit.findings.savedViews.v1`, parsed defensively.
- Tailwind tokens used: `findings-orange-*`, `fixes-emerald-*`, `security-rose-*` (all already used elsewhere).
