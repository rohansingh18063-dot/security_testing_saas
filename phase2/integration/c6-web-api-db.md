# c6-web-api-db (web: /security/api and /security/database)

Copy `phase2/apps/web/src/...` to the same paths under `apps/web/src/`.

## Hub edits (live files, not done here)
1. `apps/web/src/components/security/SecurityTabs.tsx`
   - `current` prop type: add `"api" | "database"`.
   - DOMAINS: change the API entry to `{ label: "API", moduleId: "03", href: "/security/api" }`.
   - Add `{ label: "Database", moduleId: "04", href: "/security/database" }` (place it after API).
   - Active check is `d.href === \`/security/${current}\`` so it works unchanged.
2. Hub card or link on `/security` (optional): link to both pages.

## Needs from other parts (hard dependencies)
- `@audit/shared` must export (contract 5, owner c1/shared-c): `ApiEndpointDto`, `ApiInventoryResponse`, `DbEntityDto`, `DbRelationDto`, `DbSchemaResponse`, `buildErMermaid`. Barrel additions belong to that owner.
- `@/components/architecture/MermaidDiagram` (owner b6). Props (verified against the staged file): `{ text: string; label: string; zoom?; onEdgeClick?; onRendered? }` (named export `MermaidDiagram`); `ErDiagram.tsx` already uses `text` and `label`. New dependency `mermaid` comes from b6.
- API (owner c5) endpoints `GET /v1/security/api-inventory?projectId=` and `GET /v1/security/database?projectId=`. ASSUMED response shape (types in `lib/api-db-api.ts`): `{ projects: [{ projectId, projectName, auditId|null, auditFinishedAt|null, checks: [{ checkId, name, outcome, reasonCode|null, reason|null }], inventory: ApiInventoryResponse|null }] }` and the same with `schema: DbSchemaResponse|null`. Check ids used: `api_inventory`, `db_schema_extract`. If c5 differs, adjust only `lib/api-db-api.ts` (and the field names read in the two pages).
- Findings are read via the existing `GET /v1/audits/:id/findings?moduleId=03|04` (`useAuditFindings`); no new endpoint needed.

## Other
- No env vars, npm dependencies, runner/queue registrations, worker-token scopes, CI jobs or main.ts changes.
- IMPLEMENTED_MODULES / MODULE_CHECKS additions ('03', '04') are done by their owners, not this part.
- No new Tailwind tokens: uses `security-rose`, `performance-amber`, `overview-blue` classes already used by the Secrets/Dependencies pages.
- Tests (written, not run): `components/security/api-db/format.test.ts` (vitest, pure helpers).

## Behaviour notes
- All repo-derived text (paths, files, column names, types, finding titles) is rendered as React text nodes only; titles pass `scrubText`. No HTML injection, no `dangerouslySetInnerHTML`.
- Auth column wording: "No authentication middleware detected (heuristic - verify manually)". "Auth detected" is deliberately not styled as a pass.
- Empty/unsupported states: not assessed, not applicable and error are distinct and never shown as passed; zero routes/tables says it does not mean none exist; empty findings say "No issues found in assessed scope".
- ER diagram is cut at 60 tables (`ER_MAX_ENTITIES`) with a visible notice; the table list shows everything.

## Live files read and relied on
`apps/web/src/app/security/dependencies/page.tsx`, `components/security/SecurityTabs.tsx`, `components/security/deps/{DependencyChecks,InventoryTable,SeverityChip,format}.ts(x)`, `components/security/outcome-from-check.ts`, `components/security/SecretsFindingsTable.tsx`, `components/{OutcomeBadge,EmptyState}.tsx`, `components/projects/format.ts`, `lib/security-api.ts` (`useAuditFindings`), `packages/shared/src/{deps-api,findings-api}.ts` (`scrubText`, `FindingDto`). Also relied on without re-reading: `PageHeader`, `WhatIsThisPage`, `ErrorNotice`, `useProjects`, `apiFetch`.
