# 6c-web-advisory integration note

Pages: `/readiness`, `/advisory`, `/advisory/business-logic`, `/advisory/backup`, `/advisory/privacy`. Plus `PdfDownloadButton`.
No new tokens, env vars, npm deps, migrations, queues, worker scopes, CI jobs or main.ts needs. Tests are vitest (written, not run), use `react-dom/server` only.

Revision note: the first version of these pages called endpoints that do not exist (`/readiness?projectId=`, `/advisory/summary`, `/advisory/business-logic`, `/advisory/backup-evidence`, `/advisory/privacy-evidence`, `/reports/:id/pdf`) and used locally invented DTOs. They were rewritten against the real staged controllers and DTOs (`apps/api/src/advisory/advisory.controller.ts`, `readiness/readiness.controller.ts`, `reports-pdf/reports-pdf.controller.ts`; `packages/shared/src/advisory.ts`, `readiness.ts`, `reports-pdf.ts`). No endpoint is invented in the web.

## Shared barrel / Nest / env / deps
None. Web only. `apps/web/src/lib/advisory/types.ts` re-exports the real DTO types with `export type { ... } from "@audit/shared"` (type-only, erased at build). This needs the 6a and 6b barrel additions in `packages/shared/src/index.ts` to be merged first (names used: `AdvisoryOverviewDto`, `EvidenceCreateRequest`, `EvidenceItemDto`, `EvidenceStatus`, `HypothesisDto`, `HypothesisReviewRequest`, `PdfReportDto`, `PdfReportLinkResponse`, `ReadinessDto`, `ReadinessItem`, `ReadinessResult`, `ReadinessVerdict`). The web imports no runtime value from the shared package.
It also uses two live web helpers: `useLatestAudit` from `@/lib/architecture-api` (wraps live `GET /v1/audits?projectId=`) and the existing `ErrorNotice`, `EmptyState`, `OutcomeBadge`, `PageHeader`, `WhatIsThisPage`.

## Endpoints the web calls (all exist in the staged API)
Session cookie auth; writes send the CSRF header (`ensureCsrf` + `apiFetch`).
- `GET /v1/audits?projectId=` (live) -> latest terminal audit id. Readiness is keyed by audit, not project.
- `GET /v1/readiness?auditId=` -> `ReadinessDto { auditId, projectId, computedAt, result: { verdict, label, statement, policyVersion, mandatoryBlockers[], recommendedGaps[], unassessedScope[], assessedCheckCount } }`. 404 ("No readiness verdict for this audit...") is shown through `ErrorNotice` with no verdict.
- `GET /v1/advisory/overview?projectId=` -> `AdvisoryOverviewDto`. One call feeds the hub, business-logic, backup and privacy pages (disclaimers, checklist slots with items, business rules, latest audit hypotheses, privacy signals).
- `POST /v1/advisory/evidence` body `EvidenceCreateRequest` (strict: `projectId, itemKey, kind link|attestation, title, note?, linkUrl? (https), attestationText?, ownerLabel, evidenceDate, expiresAt`). The client builds exactly this shape (`toCreateRequest`).
- `POST /v1/advisory/evidence/:id/withdraw` (no body).
- `POST /v1/advisory/business-rules` body `{ projectId, rulesText }` (max 20000).
- `POST /v1/advisory/hypotheses/:id/review` body `{ decision: confirmed|dismissed, note? }` (max 1000).
- `GET /v1/reports/pdf` (list), `POST /v1/reports/pdf` body `{ auditId }`, `GET /v1/reports/pdf/:id/link` -> `{ url, expiresAt }`, `GET /v1/reports/pdf/:id/download?token=` -> `application/pdf`. `downloadAuditPdf(auditId)` picks the newest unexpired PDF for the audit or creates one, asks for the link, accepts only a `/v1/reports/pdf/<uuid>/download?token=...` path, joins it to the API origin, fetches with the session cookie, refuses any non-PDF content type, and saves under a fixed client-side file name.
- Not called: `GET|POST /v1/readiness/policy` (no UI in this scope).

## API gaps
Read endpoints or fields the pages would like that do not exist. Nothing was invented; the page degrades as described.
1. No project-keyed readiness read. `GET /v1/readiness` needs `auditId`. The web finds the audit via the live audits list (latest terminal audit). Consequence: if that audit did not select module 21 the API returns 404 and the page shows the API message and no verdict. A `GET /v1/readiness?projectId=` (latest verdict) would remove the extra call and the 404 case.
2. `ReadinessResult` does not list checks that passed (only blockers, recommended gaps, unassessed scope, and a count). The page shows the count and says passed checks are not itemised. It cannot show a "met" list.
3. `ReadinessDto` has no per-item human reason text, only `reasonCode`; the page shows the code with underscores replaced by spaces. No `failedFindingCount` either.
4. No list endpoint for hypotheses by audit or history. The overview returns only the latest audit with advisory output (max 200). Older audits' hypotheses and their review state are not reachable.
5. No evidence edit or file upload. Evidence is create and withdraw only (schema has no `file` kind until the upload route exists, 6a TODO). The UI offers link and written statement only; correcting an item means withdrawing it and adding a new one.
6. `GET /v1/reports/pdf` is not filterable by audit; the client filters the list (capped by `LIST_LIMIT` server side), so an audit's PDF older than that window is regenerated rather than found.
7. Overview does not say whether the hypotheses were generated by the AI assist (`featureFlags.aiAssistEnabled` is returned but there is no trigger endpoint in the public controller). The web shows the AI label from `origin`/`label` only and has no "generate" button.
8. No API to read backup/privacy evidence history for withdrawn items beyond what overview returns (500 newest rows).

## Verdict rules enforced in the UI (defence in depth)
The server verdict values are `not_ready`, `conditionally_ready`, `ready_based_on_assessed_scope`. Shown verdict = worse of server verdict and a verdict derived from the lists: any blocker or `assessedCheckCount` 0 -> "Not ready"; any recommended gap or unassessed item -> at best "Conditionally ready"; an unrecognised server verdict (including a literal "ready") -> "Cannot be assessed"; the best wording is "No blockers found in the assessed scope" with a not-a-guarantee caveat, in a calm sky box (no green pass look). Advisory items never display "Passed": slot status labels are "Evidence recorded, current (not verified by us)", "Only expired evidence, not counted" and "No evidence recorded"; unknown values fall back to "No evidence recorded". The hub shows counts (e.g. "1 of 4 checklist items have current evidence recorded") or a Not assessed badge. Hypotheses without evidence are hidden; a dismissed hypothesis is labelled "Dismissed by a reviewer", never passed. All user text and links are rendered as plain text (links are not anchors).

## Edits to existing live files (not done here)
1. `apps/web/src/components/ModuleTheme.ts`: add `MODULE_SUBLINKS`: `reports: [{ href: "/readiness", label: "Production readiness" }]` and `architecture: [..., { href: "/advisory", label: "Advisory" }]` (append to the existing `/quality` entry). Pages use existing themes (`reports` sky for readiness, `architecture` indigo for advisory), so no Tailwind tokens are added. `matchModule` resolves `/advisory/*` only if you also add `{ href: "/advisory", key: "architecture" }` and `{ href: "/readiness", key: "reports" }` to `MODULE_ALIASES`.
2. PDF buttons: in `apps/web/src/components/reports/ReportsList.tsx` (each row) and `apps/web/src/app/reports/[id]/page.tsx` (header actions) add `import { PdfDownloadButton } from "@/components/advisory/PdfDownloadButton";` and render `<PdfDownloadButton auditId={report.auditId} />` (the live `ReportDto` has `auditId`; the PDF API is keyed by audit). Render it only when `FEATURE_PDF_REPORTS` style gating of 6b is on (the API refuses otherwise and the button shows that message).
3. Optional: link `/readiness` from the Overview `ReadinessCard` ("See mandatory checks").

## Gate / flag behaviour
No flag is read by the web. These pages show real API data or honest empty states. If 6a/6b gate any endpoint, the API error message is displayed via `ErrorNotice`.

## Legally sensitive
Privacy page carries a non-dismissable "Needs legal review / not legal advice" banner, plus the server-supplied disclaimers (`LEGAL_REVIEW_WORDING`, already marked for legal review in the API). Copy never claims compliance with any law or standard. Backup and privacy evidence is customer-written and explicitly "not verified by us". Privacy signals show file and line range only, never a snippet.

## Open questions
- Should the evidence form pre-fill a suggested review date (e.g. 6 months)? Currently the user must pick one (API requires `expiresAt`).
- Whether `unassessedScope` entries can contain customer text in `name`; the UI renders it as plain text either way.
