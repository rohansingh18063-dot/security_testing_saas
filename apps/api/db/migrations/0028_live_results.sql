-- 0028_live_results.sql
-- Phase 5b (live runners: Lighthouse, ZAP baseline, Playwright+axe, k6). Owner: 5b-live-runners. Number 0028 ONLY.
-- Requires 0007 (audits, audit_child_check_parent), 0027 (live_targets, live_run_leases).
--
--   live_audit_targets   which verified live target an audit should be live-tested against (one per audit)
--   live_run_results     one row per tool run: status, environment, measured_at (append-only)
--   live_measurements    MEASURED numbers (append-only)
--   live_estimates       MODELLED numbers, e.g. Lighthouse simulated throttling (append-only, separate table on
--                        purpose: an estimate can never be read as a measurement by mistake)
--   live_pages           pages visited by the bounded crawl, with axe counts (append-only)
--   live_load_results    k6 summary of one run (append-only)
--
-- Findings from these tools (ZAP alerts, Lighthouse/axe issues) go through the EXISTING findings ingest, not here.
-- Same RLS shape as 0018/0027: ENABLE + FORCE, USING + WITH CHECK on app.current_org_id, least-privilege grants.
-- Text that comes from the target (page paths) is HOSTILE: only length-bounded here; the web renders text only.
-- No page body, header, cookie or form value is stored: only paths, status codes and numbers.
BEGIN;

-- ---------------------------------------------------------- live_audit_targets
CREATE TABLE IF NOT EXISTS live_audit_targets (
  audit_id   uuid PRIMARY KEY REFERENCES audits (id) ON DELETE CASCADE,
  org_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  target_id  uuid NOT NULL REFERENCES live_targets (id) ON DELETE CASCADE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_audit_targets_org_idx ON live_audit_targets (org_id, target_id);

-- ------------------------------------------------------------ live_run_results
CREATE TABLE IF NOT EXISTS live_run_results (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id      uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  target_id     uuid NOT NULL REFERENCES live_targets (id) ON DELETE CASCADE,
  lease_id      uuid NOT NULL REFERENCES live_run_leases (id) ON DELETE CASCADE,
  tool          text NOT NULL CHECK (tool IN ('lighthouse', 'zap_baseline', 'playwright_axe', 'k6')),
  status        text NOT NULL CHECK (status IN ('completed', 'aborted_error_rate', 'killed', 'failed', 'unavailable')),
  reason_code   text CHECK (reason_code IS NULL OR reason_code ~ '^[a-z0-9_]{1,60}$'),
  -- {runner, toolVersion, throttlingMethod?, formFactor?, note?}. REQUIRED: a number without its environment is not data.
  environment   jsonb NOT NULL CHECK (jsonb_typeof(environment) = 'object' AND octet_length(environment::text) <= 2048),
  -- When the numbers were taken (worker clock, validated as a timestamp by the API). NOT NULL by design.
  measured_at   timestamptz NOT NULL,
  started_at    timestamptz NOT NULL,
  requests_made bigint NOT NULL DEFAULT 0 CHECK (requests_made >= 0),
  finding_counts jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(finding_counts) = 'object'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  -- Idempotent worker retries (INSERT ... ON CONFLICT DO NOTHING): one result per lease and tool.
  UNIQUE (lease_id, tool)
);
CREATE INDEX IF NOT EXISTS live_run_results_org_audit_idx ON live_run_results (org_id, audit_id, created_at DESC);
CREATE INDEX IF NOT EXISTS live_run_results_target_idx ON live_run_results (org_id, target_id, measured_at DESC);

-- --------------------------------------------------------------- live_measurements
CREATE TABLE IF NOT EXISTS live_measurements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id      uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  run_result_id uuid NOT NULL REFERENCES live_run_results (id) ON DELETE CASCADE,
  page_path     text CHECK (page_path IS NULL OR (char_length(page_path) BETWEEN 1 AND 500 AND page_path LIKE '/%')),
  metric        text NOT NULL CHECK (metric IN (
                  'performance_score', 'accessibility_score', 'best_practices_score', 'seo_score',
                  'fcp_ms', 'lcp_ms', 'tbt_ms', 'cls', 'speed_index_ms', 'ttfb_ms',
                  'http_req_duration_p50_ms', 'http_req_duration_p95_ms', 'http_req_duration_p99_ms',
                  'http_req_failed_rate', 'requests_per_second')),
  value         double precision NOT NULL CHECK (value = value AND value <> 'Infinity' AND value <> '-Infinity'),
  unit          text NOT NULL CHECK (unit IN ('ms', 'score', 'ratio', 'rps')),
  -- Fixed single value, kept as a column so every export/report row says it out loud.
  basis         text NOT NULL DEFAULT 'measured' CHECK (basis = 'measured'),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_measurements_org_run_idx ON live_measurements (org_id, run_result_id);

-- ----------------------------------------------------------------- live_estimates
CREATE TABLE IF NOT EXISTS live_estimates (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id      uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  run_result_id uuid NOT NULL REFERENCES live_run_results (id) ON DELETE CASCADE,
  page_path     text CHECK (page_path IS NULL OR (char_length(page_path) BETWEEN 1 AND 500 AND page_path LIKE '/%')),
  metric        text NOT NULL CHECK (metric IN (
                  'performance_score', 'accessibility_score', 'best_practices_score', 'seo_score',
                  'fcp_ms', 'lcp_ms', 'tbt_ms', 'cls', 'speed_index_ms', 'ttfb_ms')),
  value         double precision NOT NULL CHECK (value = value AND value <> 'Infinity' AND value <> '-Infinity'),
  unit          text NOT NULL CHECK (unit IN ('ms', 'score', 'ratio')),
  method        text NOT NULL CHECK (method IN ('lighthouse_simulated_throttling')),
  basis         text NOT NULL DEFAULT 'estimate' CHECK (basis = 'estimate'),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_estimates_org_run_idx ON live_estimates (org_id, run_result_id);

-- -------------------------------------------------------------------- live_pages
CREATE TABLE IF NOT EXISTS live_pages (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id            uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  run_result_id       uuid NOT NULL REFERENCES live_run_results (id) ON DELETE CASCADE,
  page_path           text NOT NULL CHECK (char_length(page_path) BETWEEN 1 AND 500 AND page_path LIKE '/%'),
  http_status         integer NOT NULL CHECK (http_status BETWEEN 0 AND 599),
  depth               integer NOT NULL CHECK (depth BETWEEN 0 AND 10),
  -- NULL = axe did not run on this page (never shown as 0 violations).
  axe_violations      integer CHECK (axe_violations IS NULL OR axe_violations >= 0),
  axe_nodes_affected  integer CHECK (axe_nodes_affected IS NULL OR axe_nodes_affected >= 0),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_result_id, page_path)
);
CREATE INDEX IF NOT EXISTS live_pages_org_run_idx ON live_pages (org_id, run_result_id);

-- ------------------------------------------------------------- live_load_results
CREATE TABLE IF NOT EXISTS live_load_results (
  run_result_id    uuid PRIMARY KEY REFERENCES live_run_results (id) ON DELETE CASCADE,
  org_id           uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id         uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  vus_max          integer NOT NULL CHECK (vus_max >= 0),
  duration_seconds double precision NOT NULL CHECK (duration_seconds >= 0),
  requests_total   bigint NOT NULL CHECK (requests_total >= 0),
  requests_per_second double precision NOT NULL CHECK (requests_per_second >= 0),
  error_rate       double precision NOT NULL CHECK (error_rate BETWEEN 0 AND 1),
  p50_ms           double precision CHECK (p50_ms IS NULL OR p50_ms >= 0),
  p95_ms           double precision CHECK (p95_ms IS NULL OR p95_ms >= 0),
  p99_ms           double precision CHECK (p99_ms IS NULL OR p99_ms >= 0),
  caps             jsonb NOT NULL CHECK (jsonb_typeof(caps) = 'object'),
  aborted_on_error_rate boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_load_results_org_idx ON live_load_results (org_id, audit_id);

-- ------------------------------------------------ guard: parent visibility (INSERT)
-- A plain FK would let org B attach rows to org A's lease/run. These triggers (SECURITY INVOKER) run under RLS,
-- so the parent must be visible to the caller and belong to the same org (and audit where applicable).
CREATE OR REPLACE FUNCTION live_run_results_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM audits a WHERE a.id = NEW.audit_id AND a.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'audit_id must reference an audit of the same org' USING ERRCODE = '23503';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM live_run_leases l
                  WHERE l.id = NEW.lease_id AND l.org_id = NEW.org_id AND l.target_id = NEW.target_id) THEN
    RAISE EXCEPTION 'lease_id must be a lease of the same org and target' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS live_run_results_parent ON live_run_results;
CREATE TRIGGER live_run_results_parent
  BEFORE INSERT ON live_run_results FOR EACH ROW EXECUTE FUNCTION live_run_results_check_parent();

CREATE OR REPLACE FUNCTION live_result_child_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM live_run_results r
                  WHERE r.id = NEW.run_result_id AND r.org_id = NEW.org_id AND r.audit_id = NEW.audit_id) THEN
    RAISE EXCEPTION 'run_result_id must reference a result of the same org and audit' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS live_measurements_parent ON live_measurements;
CREATE TRIGGER live_measurements_parent
  BEFORE INSERT ON live_measurements FOR EACH ROW EXECUTE FUNCTION live_result_child_check_parent();
DROP TRIGGER IF EXISTS live_estimates_parent ON live_estimates;
CREATE TRIGGER live_estimates_parent
  BEFORE INSERT ON live_estimates FOR EACH ROW EXECUTE FUNCTION live_result_child_check_parent();
DROP TRIGGER IF EXISTS live_pages_parent ON live_pages;
CREATE TRIGGER live_pages_parent
  BEFORE INSERT ON live_pages FOR EACH ROW EXECUTE FUNCTION live_result_child_check_parent();
DROP TRIGGER IF EXISTS live_load_results_parent ON live_load_results;
CREATE TRIGGER live_load_results_parent
  BEFORE INSERT ON live_load_results FOR EACH ROW EXECUTE FUNCTION live_result_child_check_parent();

CREATE OR REPLACE FUNCTION live_audit_targets_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM audits a WHERE a.id = NEW.audit_id AND a.org_id = NEW.org_id)
     OR NOT EXISTS (SELECT 1 FROM live_targets t WHERE t.id = NEW.target_id AND t.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'audit and target must belong to the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS live_audit_targets_parent ON live_audit_targets;
CREATE TRIGGER live_audit_targets_parent
  BEFORE INSERT ON live_audit_targets FOR EACH ROW EXECUTE FUNCTION live_audit_targets_check_parent();

-- ------------------------------------------------------------- RLS + grants
-- All six tables are append-only for audit_app: SELECT and INSERT only (no UPDATE, no DELETE).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['live_audit_targets', 'live_run_results', 'live_measurements', 'live_estimates',
                           'live_pages', 'live_load_results']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM audit_app', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO audit_app', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO audit_app '
      'USING (org_id = nullif(current_setting(''app.current_org_id'', true), '''')::uuid) '
      'WITH CHECK (org_id = nullif(current_setting(''app.current_org_id'', true), '''')::uuid)', t);
    EXECUTE format('DROP POLICY IF EXISTS migrator_all ON %I', t);
    EXECUTE format('CREATE POLICY migrator_all ON %I TO audit_migrator USING (true) WITH CHECK (true)', t);
  END LOOP;
END
$$;

COMMIT;
