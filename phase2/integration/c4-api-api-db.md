# c4 / c5 API module: API inventory (module 03) and DB schema (module 04)

Staged files (copy from `phase2/` to the same path in the repo):
- `packages/shared/src/api-inventory-api.ts` (+ `.test.ts`), `db-schema-api.ts` (+ `.test.ts`), `checks-phase2-c.ts`
- `apps/api/src/api-inventory/` : `api-inventory.module.ts`, `.controller.ts`, `.service.ts`, `.mapper.ts`, `api-inventory-internal.controller.ts`, `api-inventory-internal.service.ts`, `api-inventory.service.spec.ts`, `api-inventory-internal.service.spec.ts`

Tests are written, not run (shared: vitest; api: jest, same style as the Sprint 5 specs).

## 1. Shared barrel (`packages/shared/src/index.ts`) add
```ts
export * from './api-inventory-api.js';
export * from './db-schema-api.js';
export * from './checks-phase2-c.js';
```
Names exported (no clashes with existing barrel names expected; `InventoryRelPathSchema` is deliberately specific): `API_DISCOVERY_MODULE_ID`, `API_INVENTORY_CHECK_ID`, `MAX_API_ENDPOINTS`, `MAX_API_PARAMS`, `ApiEndpointDto`, `ApiInventoryResponse`, `ApiInventoryProjectDto`, `ApiInventoryModuleResponse`, `ApiEndpointIngestSchema`, `ApiInventoryIngestRequestSchema`, `DB_STATIC_MODULE_ID`, `DB_SCHEMA_CHECK_ID`, `MAX_DB_*`, `DbColumnDto`, `DbEntityDto`, `DbRelationDto`, `DbSchemaResponse`, `DbSchemaProjectDto`, `DbSchemaModuleResponse`, `DbSchemaIngestRequestSchema`, `buildErMermaid`, `sanitizeErLabel`, `MODULE_CHECKS_PHASE2_C`.
Both new files import only `zod` and `import type` from `./security-modules-api.js`; `checks-phase2-c.ts` imports a type from `./checks.js`.

## 2. MODULE_CHECKS and IMPLEMENTED_MODULES
- In `checks.ts` spread `...MODULE_CHECKS_PHASE2_C` (and B's object) into `MODULE_CHECKS`. `checks-phase2-c.ts` only has `import type` from `checks.ts` (erased at runtime), so there is no runtime import cycle.
- `modules.ts` IMPLEMENTED_MODULES: add `'03'`, `'04'` (with B's `'09'`, `'10'`).
- Module 03 check `api_inventory` mandatory, module 04 `db_schema_extract` NOT mandatory.

## 3. Overview derivation (needs a small edit, otherwise Overview and the new pages disagree)
`apps/api/src/overview/check-results.service.ts` `deriveModuleChecks` falls back to "completed => passed/failed by finding count". For modules 03 and 04 a COMPLETED run with zero stored endpoints/entities must be `not_assessed` with reason code `unsupported_framework` (the new pages already do this via `deriveInventoryCheck`), never `passed`. Add facts `{ apiEndpointCount }` / `{ dbEntityCount }` (counts from `api_endpoints` / `db_entities` of the audit) and reuse `deriveInventoryCheck` from `api-inventory.mapper.ts`. Until this is done Overview would show 'passed' for an audit where no framework was recognised.

## 4. Nest
- `apps/api/src/app.module.ts`: import `ApiInventoryModule` from `./api-inventory/api-inventory.module` and add it to `imports` (anywhere after `DbModule`/`AuthModule`; `ConfigModule` is global; `WorkerTokenGuard` needs only `Reflector`).
- Route order: new fixed routes `GET /v1/security/api-inventory`, `GET /v1/security/database`, `POST /v1/internal/audits/:id/api-inventory`, `POST /v1/internal/audits/:id/db-schema`. No parameter route exists under `/v1/security/*` in the live repo (checked: security, security-modules, deps controllers use fixed segments), so no ordering constraint. The internal routes share the `/internal/audits/:id/` prefix with the findings/dependencies routes under distinct final segments, no clash.

## 5. main.ts (REQUIRED)
Add next to the existing `/v1/internal/audits/:id/dependencies` line and BEFORE `app.useBodyParser('json', { limit: '1mb' })`:
```ts
app.use('/v1/internal/audits/:id/api-inventory', express.json({ limit: '20mb' }));
app.use('/v1/internal/audits/:id/db-schema', express.json({ limit: '20mb' }));
```
Constant `API_INVENTORY_MAX_BODY_BYTES = 20 MiB` (exported from `api-inventory-internal.controller.ts`). The controller also checks `content-length` (413), and `DbSchemaIngestRequestSchema` bounds the entities array to 15 MB so a valid body always fits. Block `/v1/internal/*` at the proxy as for the other internal routes.

## 6. Env, npm, worker token, CI
- Env vars: none. npm dependencies: none (`zod`, `pg`, `@nestjs/*` already used). Worker-token scope: existing `'audit'` (token must carry `auditId`; the controller rejects a token bound to another audit). Menu links, CI jobs: none from this part (web is c6; migration 0018 must run in CI after 0007 and 0015).

## 7. Runner contract for c3 (worker side)
- `POST /v1/internal/audits/:id/api-inventory` body `{ moduleId:'03', scanner, scannerVersion, endpoints: [{ method, path, framework, file, line, auth, params }], truncated? }` -> `{ received, inserted }`.
- `POST /v1/internal/audits/:id/db-schema` body `{ moduleId:'04', scanner, scannerVersion, entities: [{ name, kind, source, columns:[{name,type,nullable,primaryKey}], file }], relations: [{ from, to, via }], truncated? }` -> `{ entitiesInserted, relationsInserted }`.
- Both require the module row ('03' / '04') to be `running` (409 otherwise, also for late posts), are idempotent (re-post inserts 0), strict (unknown keys incl. column `default` are 400), and fail 400 on a body over the caps (5000 endpoints, 2000 entities, 10000 relations, 500 columns per entity). The worker MUST truncate itself to these caps before posting. Column defaults must never be sent.
- Post findings through the existing `/v1/internal/audits/:id/findings` endpoint (module '03' heuristic-auth finding, module '04' structural findings). Mark the module `completed` with zero endpoints/entities when nothing was found (the pages then show not_assessed, see section 3).

## 8. Behaviour the web (c6) can rely on
- `GET /v1/security/api-inventory?projectId=` -> `ApiInventoryModuleResponse`; `GET /v1/security/database?projectId=` -> `DbSchemaModuleResponse`. Each project carries the standard `SecurityModuleProjectDto` fields (checks, findings, summary; `groups` is `[]`) plus `inventory` / `schema`.
- Check outcome: no audit -> `not_assessed` / `no_audit_yet`; module error/skipped etc. -> its own state; completed with 0 items -> `not_assessed` / `unsupported_framework` with a fixed explanatory reason; completed with items -> `passed`, or `failed` when findings exist (same rule as Overview).
- Listing caps per audit: with `projectId` 5000 endpoints / 2000 entities / 10000 relations, without `projectId` 500 / 200 / 1000. `total` is the true count; `truncated` is true when the list is shorter than `total` or the audit holds the ingest cap.
- All strings are repo text: render as text only. Pass `schema` to `buildErMermaid` and feed the result to b6's `MermaidDiagram` (it is a flowchart, not Mermaid `erDiagram`, see the comment in `db-schema-api.ts`). `auth` is a heuristic: label `none_detected` as "No auth check detected (heuristic)", never "unauthenticated".

## 9. Known limits (state in UI / decide later)
- Migration 0018 has no `truncated` column, so the worker's own truncated flag is accepted but not stored; `truncated` on reads is derived (cap reached or listing cut). A real fix needs a nullable column added to 0018 by its owner (c2) and one line in each ingest insert.
- Text on read passes through the shared `scrubText` as defence in depth (counter logged only). A route path that legitimately resembles a secret could therefore be shown altered.

## 10. Live files read and relied on
`apps/api/src/security-modules/{security-modules.service,.controller,.mapper,.module}.ts` (project/audit query, ModuleSpec, deriveModuleCheck, re-exports of FindingRow, SEVERITY_COUNTS_SQL, cappedFindingsSql, summariesFromCounts, toFindingDtos, NO_AUDIT_*), `apps/api/src/security/security.mapper.ts` (via re-export), `apps/api/src/audits/internal/{dependencies-internal.controller,dependencies-internal.service,audit-internal.module}.ts` (token binding, lockRunningModule, mapError pattern), `apps/api/src/worker-auth/{worker-token,worker-token.guard}.ts`, `apps/api/src/ingest/ingest.service.ts` (`SYSTEM_USER_ID` import), `apps/api/src/overview/check-results.service.ts`, `apps/api/src/main.ts` (parser lines), `packages/shared/src/{checks,index,outcome,security-modules-api,deps-api,mask}.ts`, `phase2/apps/api/db/migrations/0018_api_inventory_db_schema.sql`, `phase2/packages/shared/src/architecture-api.ts` (style only).
