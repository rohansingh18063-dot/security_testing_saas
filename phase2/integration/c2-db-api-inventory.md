# c2-db-api-inventory (migration 0018)

File: `apps/api/db/migrations/0018_api_inventory_db_schema.sql` (copy from `phase2/` at the same path).

## Order and dependencies
- Run after 0007 (uses `audit_child_check_parent()`, `audits`, roles `audit_app`/`audit_migrator`) and after 0015. PostgreSQL 15+ (`NULLS NOT DISTINCT`, already required by 0009).
- Independent of 0016 (A), 0017 (B), 0019 (D). No env vars, npm deps, runner registrations, scopes, menu links, CI jobs, module-list changes or main.ts changes come from this file.

## Tables (append-only: audit_app has SELECT, INSERT only; ENABLE+FORCE RLS; USING+WITH CHECK on `app.current_org_id`; `migrator_all` policy; parent-visibility trigger on INSERT)
- `api_endpoints(id, org_id, audit_id, method, path, framework, file_path, line, auth, params text[], created_at)`; `UNIQUE (audit_id, method, path, file_path, line)`. `auth` in none_detected|middleware_detected|unknown (a heuristic; `none_detected` is not "unauthenticated"). params max 50 entries.
- `db_entities(id, org_id, audit_id, name, kind, source, columns jsonb, file_path, created_at)`; `UNIQUE (audit_id, name, source, file_path)`. kind table|model; source prisma|sql_migration|django|alembic|sqlalchemy|typeorm. `columns` must be a JSON array of at most 500 items and 256 KiB as text; element shape `{name,type,nullable,primaryKey}` is validated by the API zod schema only. Column defaults must NOT be ingested (could contain secret literals).
- `db_relations(id, org_id, audit_id, from_name, to_name, via, created_at)`; unique index `db_relations_dedupe` (audit_id, from_name, to_name, via) NULLS NOT DISTINCT. No FK to db_entities by design: relations may reference entities not captured; treat unknown ends as external.

## Notes for the API (c5) and runners (c3)
- Caps 5000 endpoints / 2000 entities are NOT in SQL; the ingest zod schema must enforce them.
- Insert with `INSERT ... ON CONFLICT DO NOTHING` (no conflict target) for idempotent retries.
- Read only via `DbService.withTenant`, bound parameters; all text is hostile repo-derived: render as text, escape in Mermaid.
- Audit deletion cascades to all three tables; 0015 needs no change (b4 checked it has no explicit child-table list).

## Live files read
`apps/api/db/migrations/0009_dependencies.sql` (style, RLS shape, parent trigger); `phase2/apps/api/db/migrations/0017_architecture_quality.sql` (sibling shape). `audit_child_check_parent()` from 0007 is relied on, not re-read.
