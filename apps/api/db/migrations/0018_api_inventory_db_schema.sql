-- 0018_api_inventory_db_schema.sql
-- Phase 2, workstream C: API inventory (module '03') and static DB schema extraction (module '04').
--   api_endpoints : routes found by static rules (method, path, framework, file:line, auth heuristic)
--   db_entities   : tables / models parsed as DATA from schema files (never executed)
--   db_relations  : foreign-key style relations between entities
-- All three are append-only (SELECT and INSERT only for audit_app), same RLS shape as 0009/0017,
-- and use the generic parent-visibility trigger audit_child_check_parent() from 0007.
-- Requires PostgreSQL 15+ (NULLS NOT DISTINCT), as 0009 already does.
--
-- Every text column is derived from the scanned repository (route paths, table and column
-- names), so it is HOSTILE input. The database only bounds lengths; the API and web render it
-- as plain text and buildErMermaid() escapes labels. No secret values are stored: only
-- structure (names, types, locations). Column DEFAULT values from schema files are deliberately
-- NOT part of the stored column shape (a default could embed a secret literal).
-- The per-audit caps (5000 endpoints / 2000 entities) are enforced by the API ingest schema;
-- the CHECKs below only bound each single row.
BEGIN;

-- ------------------------------------------------------------ api_endpoints
CREATE TABLE IF NOT EXISTS api_endpoints (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id   uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  method     text NOT NULL CHECK (char_length(method) BETWEEN 1 AND 20),
  path       text NOT NULL CHECK (char_length(path) BETWEEN 1 AND 1000),
  framework  text NOT NULL CHECK (char_length(framework) BETWEEN 1 AND 100),
  file_path  text NOT NULL CHECK (char_length(file_path) BETWEEN 1 AND 1000),
  line       integer NOT NULL CHECK (line >= 1),
  -- HEURISTIC only: 'none_detected' means no auth middleware/decorator was recognised by the
  -- rules, NOT that the endpoint is unauthenticated. 'unknown' = could not tell.
  auth       text NOT NULL CHECK (auth IN ('none_detected', 'middleware_detected', 'unknown')),
  params     text[] NOT NULL DEFAULT '{}' CHECK (cardinality(params) <= 50),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Idempotent worker retries (INSERT ... ON CONFLICT DO NOTHING).
  UNIQUE (audit_id, method, path, file_path, line)
);
CREATE INDEX IF NOT EXISTS api_endpoints_org_audit_idx ON api_endpoints (org_id, audit_id);

-- --------------------------------------------------------------- db_entities
CREATE TABLE IF NOT EXISTS db_entities (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id   uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 300),
  kind       text NOT NULL CHECK (kind IN ('table', 'model')),
  source     text NOT NULL CHECK (source IN
               ('prisma', 'sql_migration', 'django', 'alembic', 'sqlalchemy', 'typeorm')),
  -- DbEntityDto.columns: [{ name, type, nullable (bool|null), primaryKey (bool) }, ...].
  columns    jsonb NOT NULL DEFAULT '[]'
               CHECK (jsonb_typeof(columns) = 'array'
                      AND jsonb_array_length(columns) <= 500
                      AND octet_length(columns::text) <= 262144),
  file_path  text NOT NULL CHECK (char_length(file_path) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- The same table may legitimately appear in several migration files; one row per file.
  UNIQUE (audit_id, name, source, file_path)
);
CREATE INDEX IF NOT EXISTS db_entities_org_audit_idx ON db_entities (org_id, audit_id);

-- -------------------------------------------------------------- db_relations
-- from_name / to_name reference db_entities.name of the same audit by value, deliberately not by
-- foreign key: a relation may point at an entity defined in a file that was skipped or capped,
-- and a retry may deliver relations before entities. The API/web treat unknown ends as external.
CREATE TABLE IF NOT EXISTS db_relations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id   uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  from_name  text NOT NULL CHECK (char_length(from_name) BETWEEN 1 AND 300),
  to_name    text NOT NULL CHECK (char_length(to_name) BETWEEN 1 AND 300),
  -- Column or field that carries the relation, when known.
  via        text CHECK (via IS NULL OR char_length(via) <= 300),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- NULLS NOT DISTINCT so two relations with a NULL "via" still collapse on retry.
CREATE UNIQUE INDEX IF NOT EXISTS db_relations_dedupe
  ON db_relations (audit_id, from_name, to_name, via) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS db_relations_org_audit_idx ON db_relations (org_id, audit_id);

-- ------------------------------------------- guard: parent audit (INSERT)
-- Reuse the generic 0007 function (SECURITY INVOKER): RLS hides other tenants' audits, so the
-- parent must be visible and of the same org. A plain FK would not catch org B attaching rows to
-- org A's audit.
DROP TRIGGER IF EXISTS api_endpoints_check_parent ON api_endpoints;
CREATE TRIGGER api_endpoints_check_parent
  BEFORE INSERT ON api_endpoints
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();
DROP TRIGGER IF EXISTS db_entities_check_parent ON db_entities;
CREATE TRIGGER db_entities_check_parent
  BEFORE INSERT ON db_entities
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();
DROP TRIGGER IF EXISTS db_relations_check_parent ON db_relations;
CREATE TRIGGER db_relations_check_parent
  BEFORE INSERT ON db_relations
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();

-- ------------------------------------------------------------- RLS + grants
-- api_endpoints (append-only)
ALTER TABLE api_endpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_endpoints FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON api_endpoints FROM audit_app;
GRANT SELECT, INSERT ON api_endpoints TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON api_endpoints;
CREATE POLICY tenant_isolation ON api_endpoints TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON api_endpoints;
CREATE POLICY migrator_all ON api_endpoints TO audit_migrator USING (true) WITH CHECK (true);

-- db_entities (append-only)
ALTER TABLE db_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE db_entities FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON db_entities FROM audit_app;
GRANT SELECT, INSERT ON db_entities TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON db_entities;
CREATE POLICY tenant_isolation ON db_entities TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON db_entities;
CREATE POLICY migrator_all ON db_entities TO audit_migrator USING (true) WITH CHECK (true);

-- db_relations (append-only)
ALTER TABLE db_relations ENABLE ROW LEVEL SECURITY;
ALTER TABLE db_relations FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON db_relations FROM audit_app;
GRANT SELECT, INSERT ON db_relations TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON db_relations;
CREATE POLICY tenant_isolation ON db_relations TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON db_relations;
CREATE POLICY migrator_all ON db_relations TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
