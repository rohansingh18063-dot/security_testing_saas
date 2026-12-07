# b5-api-architecture (ArchitectureModule: public reads + worker ingest for modules 09 and 10)

Files: `apps/api/src/architecture/` (copy from `phase2/` at the same path): `architecture.module.ts`, `architecture.controller.ts`, `architecture.service.ts`, `architecture.mapper.ts`, `architecture-internal.controller.ts`, `architecture-internal.service.ts`, and four `*.spec.ts` (jest, written not run).

## Shared barrel (packages/shared/src/index.ts)
Add `export * from './architecture-api';` (file staged by workstream B at `phase2/packages/shared/src/architecture-api.ts`; this module imports `MAX_ARCH_NODES_PER_DIAGRAM`, `MAX_ARCH_EDGES_PER_DIAGRAM`, `MAX_QUALITY_LIST_ITEMS`, `ArchitectureDiagramKindSchema`, `ArchitectureIngestRequestSchema`, `QualityIngestRequestSchema` and the DTO types from `@audit/shared`).

## Nest
`apps/api/src/app.module.ts`: import `ArchitectureModule` from `./architecture/architecture.module` and add it to `imports`. It imports `DbModule` and `AuthModule` itself; `WorkerTokenGuard` needs only `Reflector`.

## main.ts (REQUIRED, body limit 10 MB)
The global JSON parser is 1 MB. Add next to the existing findings/dependencies lines (same `express.json` import, same position, before `app.useBodyParser`):
```ts
app.use('/v1/internal/audits/:id/architecture', express.json({ limit: '10mb' }));
app.use('/v1/internal/audits/:id/quality', express.json({ limit: '10mb' }));
```
The controllers re-check `Content-Length` against 10 MB (`ARCHITECTURE_MAX_BODY_BYTES`) and answer 413. The parser runs before guards, so keep `/v1/internal/*` blocked at the proxy. Worker advice: post one diagram per request (a single diagram is at most 2000 nodes + 10000 edges); the endpoint accepts 1-3 diagrams per call and is idempotent, so separate posts merge.

## Endpoints
- `GET /v1/audits/:id/architecture?diagram=folders|modules|system` (default `folders`) -> `ArchitectureGraphDto`. SessionGuard, withTenant, 404 for foreign/missing audit, 400 for a bad diagram or id. Reads cap+1 rows (2000 nodes / 10000 edges) to set `truncated`; edges to cut-off nodes are dropped. An audit with no stored graph returns empty arrays: the web page must show the module 10 state (from the audit's module outcomes) and never present an empty graph as a pass.
- `GET /v1/audits/:id/quality` -> `CodeQualityDto`; 404 `{ code: 'no_quality_data' }` when the audit exists but has no metrics (distinguish from a foreign audit by `code`).
- `POST /v1/internal/audits/:id/architecture` -> `{ nodesInserted, edgesInserted }`; token scope `audit` bound to the audit id; module `10` must be `running` (409 otherwise); body `ArchitectureIngestRequestSchema`.
- `POST /v1/internal/audits/:id/quality` -> `{ stored }`; same protection; module `09` must be `running`; body `QualityIngestRequestSchema`; first post wins (`stored:false` on a re-post).
- Route order: no conflict with `GET /v1/audits/:id` or `/v1/audits/:id/findings|dependencies|sbom`; paths are distinct segments. No ordering requirement for module registration.

## Extra validation beyond the shared schema (because migration 0017 is stricter)
Node/edge keys over 500 chars, paths over 1000 chars, and an edge of kind `inferred` with evidence `confirmed` are rejected with 400 before touching the DB (otherwise a CHECK violation would surface as a 500). Metrics JSON over 1.9 MB text is 400 `metrics_too_large` (table CHECK is 2 MiB).

## Known gap (decision for the integrator / owner of 0017)
The worker's per-diagram `truncated` flag in `ArchitectureIngestRequestSchema` is accepted but NOT persisted: migration 0017 has no column for it. The public `truncated` therefore only means "read cap reached". If worker-side truncation must be shown, add `architecture_diagrams(audit_id, diagram, truncated, PK(audit_id, diagram))` (append-only, RLS, parent trigger) to 0017 and read it in `ArchitectureService.graph` (`toGraphDto` already takes a `workerTruncated` argument). Quality `truncated` is persisted in `code_metrics.truncated`.

## Env vars, npm dependencies, worker-token scopes, CI, menu
None new. No scope change (existing `audit` scope). Web menu (`/architecture`, `/quality`) belongs to b6. IMPLEMENTED_MODULES / MODULE_CHECKS additions are in the shared/worker notes ('09', '10'), not here.

## Dependencies on migration and other parts
Requires migration `0017_architecture_quality.sql` (b4) and the existing `audits`, `audit_modules` tables. The worker (b3) must post only while its module is `running` and must send `moduleId` '10' (architecture) / '09' (quality).

## Privacy
Graph content (labels, paths, keys, notes) is never logged; logs carry audit id and counts only; zod errors are reduced to path + issue code; Postgres errors become a generic 500 with only the SQLSTATE logged.

## Live files read and relied on
`apps/api/src/audits/internal/dependencies-internal.{controller,service}.ts` and `.spec.ts` (reference pattern), `audit-internal.module.ts`, `DEPENDENCIES_NOTES.md`, `apps/api/src/security/deps.controller.ts`, `deps.service.ts`, `security.module.ts`, `apps/api/src/worker-auth/worker-token.guard.ts`, `worker-token.ts`, `apps/api/src/main.ts` (parser lines 39-42), `apps/api/src/ingest/ingest.service.ts` (`SYSTEM_USER_ID`), `apps/api/src/auth` (`SessionGuard`, `CurrentUser`, `AuthUser`, `skip-csrf.decorator`), `apps/api/src/db/db.service.ts` (`withTenant`), `docs/test-run/CONTRACT-CHANGES.md`.
