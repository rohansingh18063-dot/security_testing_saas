-- 0011_check_results_scores.sql
-- Coverage and scores: per-check outcomes and the stored score summary of one audit.
--   check_results   one row per planned check of every module of the audit (append-only).
--   score_summaries one row per audit, the computeScores() result (append-only).
-- Written by the audit finish hook (order 20). Same RLS shape as 0008 / 0009.
BEGIN;

-- ------------------------------------------------------------ check_results
CREATE TABLE IF NOT EXISTS check_results (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id    uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  module_id   text NOT NULL,
  check_id    text NOT NULL,
  -- The five outcome states; must stay equal to OutcomeState in @audit/shared.
  outcome     text NOT NULL
              CHECK (outcome IN ('passed', 'failed', 'not_assessed', 'not_applicable', 'error')),
  reason_code text,
  reason      text,
  mandatory   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- Idempotent finish hook (INSERT ... ON CONFLICT DO NOTHING).
  UNIQUE (audit_id, module_id, check_id)
);
CREATE INDEX IF NOT EXISTS check_results_org_audit_idx
  ON check_results (org_id, audit_id);

-- ---------------------------------------------------------- score_summaries
CREATE TABLE IF NOT EXISTS score_summaries (
  audit_id        uuid PRIMARY KEY REFERENCES audits (id) ON DELETE CASCADE,
  org_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  formula_version text NOT NULL,
  summary         jsonb NOT NULL,
  partial         boolean NOT NULL,
  readiness       text NOT NULL
                  CHECK (readiness IN ('not_ready', 'conditionally_ready', 'ready_assessed_scope')),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS score_summaries_org_created_idx
  ON score_summaries (org_id, created_at DESC);

-- ------------------------------------------- guard: parent audit (INSERT)
-- Reuse the generic 0007 function (SECURITY INVOKER): the audit must be visible under RLS
-- and belong to the same org, so org B cannot attach rows to org A's audit.
DROP TRIGGER IF EXISTS check_results_check_parent ON check_results;
CREATE TRIGGER check_results_check_parent
  BEFORE INSERT ON check_results
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();
DROP TRIGGER IF EXISTS score_summaries_check_parent ON score_summaries;
CREATE TRIGGER score_summaries_check_parent
  BEFORE INSERT ON score_summaries
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();

-- ------------------------------------------------------------- RLS + grants
-- check_results (append-only)
ALTER TABLE check_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE check_results FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON check_results FROM audit_app;
GRANT SELECT, INSERT ON check_results TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON check_results;
CREATE POLICY tenant_isolation ON check_results TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON check_results;
CREATE POLICY migrator_all ON check_results TO audit_migrator USING (true) WITH CHECK (true);

-- score_summaries (append-only)
ALTER TABLE score_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE score_summaries FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON score_summaries FROM audit_app;
GRANT SELECT, INSERT ON score_summaries TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON score_summaries;
CREATE POLICY tenant_isolation ON score_summaries TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON score_summaries;
CREATE POLICY migrator_all ON score_summaries TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
