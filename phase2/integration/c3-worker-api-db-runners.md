# c3-worker-api-db-runners (workstream C: worker runners for module 03 API discovery and module 04 Database static)

All paths relative to `phase2/`; copy to the same path in the repo. Tests are written (vitest), not run. Nothing here was compiled.

## Staged files
- `workers/audit-worker/src/runners/api-discovery.ts` : `apiDiscoveryRunner` ('03'), `createApiDiscoveryRunner`, `sanitizeInventory`, `constrainFindings`
- `workers/audit-worker/src/runners/db-static.ts` : `dbStaticRunner` ('04'), `createDbStaticRunner`
- `workers/audit-worker/src/runners/db/{text,types,collect,schema}.ts`
- `workers/audit-worker/src/runners/db/parsers/{sql,prisma,django,alembic}.ts` (pure, size-capped, text in / tables out)
- `workers/audit-worker/src/api-client.phase2-c.ts` : `Phase2CApiMethods` (`postApiInventory`, `postDbSchema`), `createPhase2CApiMethods`, `PhaseCCallFn`
- tests next to each file: `api-discovery.test.ts`, `db-static.test.ts`, `db/collect.test.ts`, `db/schema.test.ts`, `db/parsers/{sql,prisma,django,alembic}.test.ts`

## 1. Runner registration (`workers/audit-worker/src/runners/index.ts`)
    import { apiDiscoveryRunner } from './api-discovery.js';
    import { dbStaticRunner } from './db-static.js';
    registry.set('03', apiDiscoveryRunner);
    registry.set('04', dbStaticRunner);
Update the comment above the registry (03 and 04 now have runners).

## 2. api-client.ts (live): two small edits (same pattern as B's `api-client.phase2.ts`)
1. `import { createPhase2CApiMethods, type Phase2CApiMethods } from './api-client.phase2-c.js';` and `export interface ApiClient extends Phase2CApiMethods, Phase2ApiMethods { ... }` (drop the B part if B is not merged).
2. In the object returned by `createApiClient`: `...createPhase2CApiMethods(call, auditPath, o.timeoutMs),` (the private `call` has the `PhaseCCallFn` signature).
Endpoints: `POST /v1/internal/audits/:id/api-inventory` and `/db-schema` (owner c4/c5, timeout >= 60 s, scope 'audit'). The runners cast `ctx.api` to `ApiClient & Phase2CApiMethods`, so they compile before this merge; the cast is harmless afterwards. Request types are the zod-inferred `ApiInventoryIngestRequest` / `DbSchemaIngestRequest` from `@audit/shared` (strict schemas: the runners send exactly their keys, no extras).

## 3. Scanners barrel (REQUIRED, from c1): `api-discovery.ts` imports `API_ROUTES_SCANNER_NAME`, `parseApiRoutes`, type `ApiRoutesExtraction` from `@audit/scanners`
Add to `workers/scanners/src/index.ts` the exports listed in `phase2/integration/c1-rules-api-routes.md` section "Edits to LIVE files" item 1. Without it the worker does not link.
Also item 2 of that file is REQUIRED for module 01: the AppSec runner mounts all of `rules/semgrep`, so it would run the api-routes rules; the one-line `api-route-` skip in `workers/scanners/semgrep/src/adapter.ts` fixes that. Module 03 here mounts only `RULES_DIR/api-routes`.

## 4. Env vars (read from `process.env` inside the runner; `config.ts` is not touched)
| Name | Rule | Default | Fake example |
|---|---|---|---|
| `API_ROUTES_RULES_DIR` | optional, non-empty path | `<RULES_DIR or ./rules/semgrep>/api-routes` | `./rules/semgrep/api-routes` |
`SCANNER_IMAGE_SEMGREP`, `RULES_DIR`, `AUDIT_TMP_DIR`, `DOCKER_BIN` are the existing variables. Module 04 needs no env and no container. Add `API_ROUTES_RULES_DIR` (commented, optional) to `.env.example` if the integrator wants it documented.

## 5. Everything else
- npm dependencies: none. Docker/image changes: none (module 03 reuses the semgrep image and the sandbox helper; module 04 runs no container). Worker-token scope changes: none (the runners use the job's token, scope 'audit'). Menu links, CI jobs, main.ts, route order: none from this part.
- Checks / modules (owner c-shared, `checks-phase2-c.ts`): `IMPLEMENTED_MODULES` add `'03'`, `'04'`. `api_inventory` mandatory, `db_schema_extract` not mandatory.
- Live files read and relied on: `workers/audit-worker/src/{runner,api-client,config}.ts`, `runners/{index,secrets,appsec}.ts` (error mapping, posting before returning, job dir, mounts), `runners/appsec/language-scan.ts` (imported as is), `sandbox/container.ts` (`runScannerContainer`, `extraMounts`), `packages/shared/src/{finding,findings-api,schemas}.ts`, `workers/scanners/src/index.ts`. Staged files relied on: `phase2/packages/shared/src/{api-inventory-api,db-schema-api}.ts`, `phase2/workers/scanners/src/api-routes-adapter.ts`, `phase2/integration/{c1,c2,c4}*.md`. Live `appsec.ts` constants imported: `APPSEC_FINDINGS_BATCH`, `APPSEC_VERSION_LABEL`, `DEFAULT_RULES_DIR`, `DEFAULT_SEMGREP_IMAGE`.

## Behaviour another part must know
**Module 03** (semgrep container, no network, `/scan` read-only, `/rules` = api-routes only, never executes code)
- `not_applicable` `no_supported_source_files` only when the language walk found no JS/TS/Python files AND was not truncated. Missing image/rules dir, non-zero exit, no report, unparseable report: `ModuleError('tool')` (never "no routes"). Docker unreachable: `infra`; timeout: `timeout`.
- Posts the inventory (`moduleId:'03', scanner:'semgrep-api-routes', scannerVersion, endpoints, truncated`) BEFORE the findings. Sends an empty inventory when no route was recognised and returns `completed` (c4 shows that as not_assessed `unsupported_framework`). Records not sent (bad method/path/file/line) are dropped and counted in `summary.endpointsDropped`; duplicates removed on (method, path, file, line); caps 5000 endpoints / 50 params.
- Findings (the adapter's heuristic `api-route-no-auth-detected`): this runner forces severity <= low, confidence never 'confirmed', heuristic wording in the description, and removes `raw`/`evidence` (matched source lines could be secrets).
- Summary keys: scanner, scannerVersion, endpointCount, frameworks, dynamicPathCount, unresolvedMounts, endpointsDropped, findingsCount, languages, languageScanTruncated, scanErrorCount, truncated, durationMs.

**Module 04** (pure TypeScript, no container; files read as text: regular files only, symlinks never followed, 1 MiB per file, 16 MiB / 400 files total, depth 12, 50 000 walk entries, node_modules/.git/vendor/venv/dist/build skipped)
- Sources: Prisma `*.prisma`; SQL `*.sql` (all applied together in path order); Django `models.py` / `models/*.py` (Django `migrations/` are not parsed); Alembic `*/versions/*.py` (`upgrade()` only, ordered by the `down_revision` chain when linear, else by path). Defaults are never read or sent.
- Outcomes: `not_applicable` `no_supported_schema_files` (nothing found, walk complete); `not_assessed` with `workspace_too_large_to_scan` (walk cut off, nothing found), `schema_files_too_large` (only oversize files), `schema_framework_not_supported` (TypeORM `*.entity.ts` by file name, or a SQLAlchemy `models.py`, and no entities parsed). Otherwise `completed`, with zero entities allowed (summary has `entityCount: 0`). The SQLAlchemy and TypeORM sources exist in the shared enum but have NO parser in this build.
- Posts the schema (`moduleId:'04', scanner:'static-schema-parser', scannerVersion:'1.0.0', entities, relations, truncated`; no `sources` key, the ingest schema is strict) then findings. Entity JSON is kept under the 200 KB per-entity and 15 MB total bounds (truncation sets `truncated`). Relations capped at 5000 (API allows 10000).
- Findings (module '04', scanner `static-schema-parser`, fixed text, table names reduced to `[A-Za-z0-9_$.]`): `db-table-without-primary-key` (low, likely; only when the parser fully understood the table's keys) and `db-foreign-key-without-index` (info, potential; SQL migrations only, not MySQL-style files, not when any statement about the table was unread or an expression index exists). Both say "static check". Django/Prisma/Alembic FK-index findings are deliberately not raised.
- `summary.notParsedStatements` counts create/alter/drop statements and ORM calls that were seen but not understood: the schema may be incomplete by that many. The web (c6) should show it.
- Fixtures in `fixtures/` hold no schema files (the Flask apps create tables from inline Python strings, which is out of scope), so parser tests use inline samples; module 04 on those fixtures correctly returns `not_applicable`.

## Assumptions and UNVERIFIED items
- SQL grammar is a conservative subset written from PostgreSQL/SQLite/MySQL syntax as known, never run against a real dump. Standard-SQL strings (no backslash escape). Schemas are ignored when matching table names (`a.users` and `b.users` collide). InnoDB creating an index for FK columns is stated from memory; that is why MySQL-style files get no FK-index finding.
- Alembic/Django/Prisma parsers follow the documented APIs/syntax; not verified against every version. Django implicit `id` is labelled `AutoField (implicit)` (BigAutoField is possible via settings).
- Vitest expectations were traced by hand, not run; expect small fixes on the first real run (regex edge cases are the likely place).
- The `ApiClient` interface and `ModuleRunContext.api` type are only extended after the merge in section 2.
- Overview derivation (c4 integration file, section 3) must treat a completed 03/04 with zero rows as not_assessed, otherwise Overview shows 'passed'.
