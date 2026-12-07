-- 0017_architecture_quality.sql
-- Phase 2, workstream B: architecture graph (module '10') and code metrics (module '09').
--   architecture_nodes / architecture_edges : the three diagrams ('folders', 'modules', 'system')
--   code_metrics                            : one metrics document per audit
-- All three are append-only (SELECT and INSERT only for audit_app), same RLS shape as 0009,
-- and use the generic parent-visibility trigger audit_child_check_parent() from 0007.
-- Requires PostgreSQL 15+ (NULLS NOT DISTINCT), as 0009 already does.
--
-- Every text column here is derived from the scanned repository (paths, folder names, notes), so
-- it is HOSTILE input. The database only bounds lengths; the API and web treat it as plain text
-- and buildMermaid() escapes labels. No secret values are stored: nodes, edges and metrics hold
-- file paths, counts and import relationships only.
-- The per-audit caps (2000 nodes / 10000 edges per diagram) are enforced by the API ingest schema;
-- the table CHECKs below only bound each single row.
BEGIN;

-- ------------------------------------------------------- architecture_nodes
CREATE TABLE IF NOT EXISTS architecture_nodes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id   uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  diagram    text NOT NULL CHECK (diagram IN ('folders', 'modules', 'system')),
  node_key   text NOT NULL CHECK (char_length(node_key) BETWEEN 1 AND 500),
  label      text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 300),
  kind       text NOT NULL CHECK (kind IN ('folder', 'module', 'package', 'external')),
  file_count integer NOT NULL DEFAULT 0 CHECK (file_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Idempotent worker retries (INSERT ... ON CONFLICT DO NOTHING).
  UNIQUE (audit_id, diagram, node_key)
);
CREATE INDEX IF NOT EXISTS architecture_nodes_org_audit_idx
  ON architecture_nodes (org_id, audit_id, diagram);

-- ------------------------------------------------------- architecture_edges
-- from_key / to_key reference node_key of the same audit and diagram by value, deliberately not
-- by foreign key: a retry may deliver edges before nodes, and an edge to a node dropped by the
-- node cap must not fail the whole ingest. The API drops edges whose endpoints are unknown.
CREATE TABLE IF NOT EXISTS architecture_edges (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id   uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  diagram    text NOT NULL CHECK (diagram IN ('folders', 'modules', 'system')),
  from_key   text NOT NULL CHECK (char_length(from_key) BETWEEN 1 AND 500),
  to_key     text NOT NULL CHECK (char_length(to_key) BETWEEN 1 AND 500),
  kind       text NOT NULL CHECK (kind IN ('import', 'route', 'db', 'external', 'inferred')),
  -- 'confirmed' = backed by file:line of a real statement; 'inferred' = heuristic (drawn dashed).
  evidence   text NOT NULL CHECK (evidence IN ('confirmed', 'inferred')),
  file_path  text CHECK (file_path IS NULL OR char_length(file_path) <= 1000),
  line       integer CHECK (line IS NULL OR line >= 1),
  note       text CHECK (note IS NULL OR char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- A confirmed edge must say where it was seen; an inferred edge never claims a location
  -- requirement, but may carry one.
  CONSTRAINT architecture_edges_confirmed_has_location
    CHECK (evidence <> 'confirmed' OR (file_path IS NOT NULL AND line IS NOT NULL)),
  -- 'inferred' kind can never be presented as confirmed.
  CONSTRAINT architecture_edges_inferred_kind_consistent
    CHECK (kind <> 'inferred' OR evidence = 'inferred')
);
-- Idempotent retries. NULLS NOT DISTINCT so two edges with a NULL location still collapse.
CREATE UNIQUE INDEX IF NOT EXISTS architecture_edges_dedupe
  ON architecture_edges (audit_id, diagram, from_key, to_key, kind, evidence, file_path, line)
  NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS architecture_edges_org_audit_idx
  ON architecture_edges (org_id, audit_id, diagram);

-- ------------------------------------------------------------- code_metrics
-- One document per audit (CodeQualityDto.metrics): largeFiles, complexFunctions,
-- circularDependencies, orphanModules, filesAnalysed. Size-bounded; the API validates the shape.
CREATE TABLE IF NOT EXISTS code_metrics (
  audit_id   uuid PRIMARY KEY REFERENCES audits (id) ON DELETE CASCADE,
  org_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  metrics    jsonb NOT NULL CHECK (jsonb_typeof(metrics) = 'object'
                                   AND octet_length(metrics::text) <= 2097152),
  truncated  boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS code_metrics_org_audit_idx ON code_metrics (org_id, audit_id);

-- ------------------------------------------- guard: parent audit (INSERT)
-- Reuse the generic 0007 function (SECURITY INVOKER): RLS hides other tenants' audits, so the
-- parent must be visible and of the same org. A plain FK would not catch org B attaching rows to
-- org A's audit.
DROP TRIGGER IF EXISTS architecture_nodes_check_parent ON architecture_nodes;
CREATE TRIGGER architecture_nodes_check_parent
  BEFORE INSERT ON architecture_nodes
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();
DROP TRIGGER IF EXISTS architecture_edges_check_parent ON architecture_edges;
CREATE TRIGGER architecture_edges_check_parent
  BEFORE INSERT ON architecture_edges
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();
DROP TRIGGER IF EXISTS code_metrics_check_parent ON code_metrics;
CREATE TRIGGER code_metrics_check_parent
  BEFORE INSERT ON code_metrics
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();

-- ------------------------------------------------------------- RLS + grants
-- architecture_nodes (append-only)
ALTER TABLE architecture_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE architecture_nodes FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON architecture_nodes FROM audit_app;
GRANT SELECT, INSERT ON architecture_nodes TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON architecture_nodes;
CREATE POLICY tenant_isolation ON architecture_nodes TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON architecture_nodes;
CREATE POLICY migrator_all ON architecture_nodes TO audit_migrator USING (true) WITH CHECK (true);

-- architecture_edges (append-only)
ALTER TABLE architecture_edges ENABLE ROW LEVEL SECURITY;
ALTER TABLE architecture_edges FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON architecture_edges FROM audit_app;
GRANT SELECT, INSERT ON architecture_edges TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON architecture_edges;
CREATE POLICY tenant_isolation ON architecture_edges TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON architecture_edges;
CREATE POLICY migrator_all ON architecture_edges TO audit_migrator USING (true) WITH CHECK (true);

-- code_metrics (append-only)
ALTER TABLE code_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE code_metrics FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON code_metrics FROM audit_app;
GRANT SELECT, INSERT ON code_metrics TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON code_metrics;
CREATE POLICY tenant_isolation ON code_metrics TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON code_metrics;
CREATE POLICY migrator_all ON code_metrics TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
