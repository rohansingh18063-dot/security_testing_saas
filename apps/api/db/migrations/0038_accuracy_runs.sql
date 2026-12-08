-- 0038_accuracy_runs.sql   (Phase B, task B7: accuracy gate and storage)
-- accuracy_runs: measured precision/recall per (module, language, split) from the accuracy harness
--   (tools/accuracy-harness, scripts/accuracy-all.*). GLOBAL, PRODUCT-LEVEL data: it describes how well our own
--   detectors do on our own synthetic fixtures. It holds NO customer data, so there is no org_id and no tenant policy.
--   (Listed in GLOBAL_TABLES of tests/tenant-isolation/phase37-catalog.test.ts.)
-- Access model, same family as status_components (0034) but stricter on writes:
--   * audit_app: SELECT only (the API reads the latest run per module; every signed-in user may see it).
--   * Rows are written ONLY by accuracy_record_run(jsonb), a SECURITY DEFINER function with a fixed search_path, which
--     validates every row. It is reached by the staff-token route POST /v1/staff/accuracy/runs or by
--     scripts/load-accuracy-results.mjs. Rows can never be updated or deleted, not even by the owner role (trigger).
-- Nothing here says a detector is correct, only what was measured on N synthetic cases.
-- Requires 0001..0003 (roles) and 0034 (p7d_append_only trigger function).
BEGIN;

CREATE TABLE IF NOT EXISTS accuracy_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id           uuid NOT NULL,                       -- groups the rows of one load
  run_at           timestamptz NOT NULL,                -- when the harness produced the numbers (generatedAt)
  loaded_at        timestamptz NOT NULL DEFAULT now(),
  loaded_by        text NOT NULL CHECK (loaded_by ~ '^[A-Za-z0-9_.@:-]{1,64}$'),
  git_sha          text NOT NULL CHECK (git_sha = 'unknown' OR git_sha ~ '^[0-9a-f]{7,40}$'),
  tool_versions    jsonb NOT NULL CHECK (jsonb_typeof(tool_versions) = 'array' AND jsonb_array_length(tool_versions) <= 20),
  module_id        text NOT NULL CHECK (module_id ~ '^[0-9]{2}$'),
  split            text NOT NULL CHECK (split IN ('all', 'dev', 'holdout')),
  language         text NOT NULL CHECK (language ~ '^[a-z0-9_+#-]{1,30}$'),   -- 'all' = every language
  n_positive       integer NOT NULL CHECK (n_positive >= 0),   -- tp + fn: planted issues this row was scored on
  n_negative       integer CHECK (n_negative IS NULL OR n_negative >= 0),     -- NULL = the harness does not report it
  tp               integer NOT NULL CHECK (tp >= 0),
  fp               integer NOT NULL CHECK (fp >= 0),
  fn               integer NOT NULL CHECK (fn >= 0),
  precision        double precision CHECK (precision IS NULL OR precision BETWEEN 0 AND 1),
  precision_ci_low  double precision CHECK (precision_ci_low IS NULL OR precision_ci_low BETWEEN 0 AND 1),
  precision_ci_high double precision CHECK (precision_ci_high IS NULL OR precision_ci_high BETWEEN 0 AND 1),
  recall           double precision CHECK (recall IS NULL OR recall BETWEEN 0 AND 1),
  recall_ci_low    double precision CHECK (recall_ci_low IS NULL OR recall_ci_low BETWEEN 0 AND 1),
  recall_ci_high   double precision CHECK (recall_ci_high IS NULL OR recall_ci_high BETWEEN 0 AND 1),
  corpus_version   text CHECK (corpus_version IS NULL OR length(corpus_version) BETWEEN 1 AND 64),  -- NULL = not recorded
  CONSTRAINT accuracy_runs_counts CHECK (n_positive = tp + fn),
  CONSTRAINT accuracy_runs_ci_order CHECK (
    (precision_ci_low IS NULL OR precision_ci_high IS NULL OR precision_ci_low <= precision_ci_high)
    AND (recall_ci_low IS NULL OR recall_ci_high IS NULL OR recall_ci_low <= recall_ci_high))
);
-- Loading the same file twice is a no-op: one row per (run time, commit, module, split, language).
CREATE UNIQUE INDEX IF NOT EXISTS accuracy_runs_cell_uq ON accuracy_runs (run_at, git_sha, module_id, split, language);
CREATE INDEX IF NOT EXISTS accuracy_runs_module_idx ON accuracy_runs (module_id, run_at DESC);

DROP TRIGGER IF EXISTS accuracy_runs_append_only ON accuracy_runs;
CREATE TRIGGER accuracy_runs_append_only BEFORE UPDATE OR DELETE ON accuracy_runs
  FOR EACH ROW EXECUTE FUNCTION p7d_append_only();

ALTER TABLE accuracy_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE accuracy_runs FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON accuracy_runs FROM audit_app;
GRANT SELECT ON accuracy_runs TO audit_app;                 -- SELECT only: no INSERT, UPDATE or DELETE
DROP POLICY IF EXISTS app_read ON accuracy_runs;
CREATE POLICY app_read ON accuracy_runs FOR SELECT TO audit_app USING (true);
DROP POLICY IF EXISTS migrator_all ON accuracy_runs;        -- the SECURITY DEFINER function runs as the owner
CREATE POLICY migrator_all ON accuracy_runs TO audit_migrator USING (true) WITH CHECK (true);

-- The ONLY write door. p_rows is a jsonb array of row objects (camelCase keys, see below). The whole call is
-- one statement list inside the caller's transaction, so a bad row rolls back every row. Returns rows inserted
-- (already-present rows are skipped by the unique index). Table constraints re-check every value.
CREATE OR REPLACE FUNCTION accuracy_record_run(p_loaded_by text, p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_run uuid := gen_random_uuid();
  v_n   integer;
BEGIN
  IF p_loaded_by IS NULL OR p_loaded_by !~ '^[A-Za-z0-9_.@:-]{1,64}$' THEN
    RAISE EXCEPTION 'accuracy_record_run: invalid loaded_by' USING ERRCODE = '22023';
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'accuracy_record_run: p_rows must be a JSON array of 1 to 500 rows' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.accuracy_runs (
    run_id, run_at, loaded_by, git_sha, tool_versions, module_id, split, language, n_positive, n_negative,
    tp, fp, fn, precision, precision_ci_low, precision_ci_high, recall, recall_ci_low, recall_ci_high, corpus_version)
  SELECT v_run, (r->>'runAt')::timestamptz, p_loaded_by, coalesce(r->>'gitSha', 'unknown'),
         coalesce(r->'toolVersions', '[]'::jsonb), r->>'moduleId', r->>'split', r->>'language',
         (r->>'nPositive')::integer, (r->>'nNegative')::integer,
         (r->>'tp')::integer, (r->>'fp')::integer, (r->>'fn')::integer,
         (r->>'precision')::double precision, (r->>'precisionCiLow')::double precision, (r->>'precisionCiHigh')::double precision,
         (r->>'recall')::double precision, (r->>'recallCiLow')::double precision, (r->>'recallCiHigh')::double precision,
         r->>'corpusVersion'
    FROM jsonb_array_elements(p_rows) AS r
  ON CONFLICT (run_at, git_sha, module_id, split, language) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;
REVOKE ALL ON FUNCTION accuracy_record_run(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION accuracy_record_run(text, jsonb) TO audit_app;

COMMIT;
