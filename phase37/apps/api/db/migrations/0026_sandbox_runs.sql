-- 0026_sandbox_runs.sql  (Phase 4a, Mode B build/test sandbox)
-- NOT APPROVED TO RUN CUSTOMER CODE until gate G4 passes. These tables only record intent and results;
-- the feature flag FEATURE_MODE_B_ENABLED (default false) and the guard in apps/api/src/sandbox decide.
--
--   sandbox_optins          : append-only org opt-in / opt-out events (latest row wins).
--   sandbox_g4_acks         : append-only record that an org owner acknowledged the risk against a given
--                             G4 pen-test report reference. A new report reference invalidates old acks.
--   sandbox_runs            : immutable request row (what was asked, by whom).
--   sandbox_run_events      : append-only status transitions (latest event = current status).
--   sandbox_run_results     : immutable parsed result summary (one per run). No raw logs, no test messages.
-- Same RLS shape as 0019 (ENABLE + FORCE, USING + WITH CHECK on app.current_org_id). No UPDATE or DELETE
-- is granted on any of these tables.
BEGIN;

CREATE TABLE IF NOT EXISTS sandbox_optins (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  enabled     boolean NOT NULL,
  notice_version text NOT NULL CHECK (char_length(notice_version) BETWEEN 1 AND 40),
  -- users.id of the owner. No FK: users is global and unreachable by audit_app (same reason as 0019).
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sandbox_optins_org_idx ON sandbox_optins (org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sandbox_g4_acks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- Copy of SANDBOX_G4_REPORT_REF at the time of acknowledgement (opaque id, e.g. 'G4-2027-03-acme-pentest').
  g4_report_ref   text NOT NULL CHECK (char_length(g4_report_ref) BETWEEN 3 AND 200),
  notice_version  text NOT NULL CHECK (char_length(notice_version) BETWEEN 1 AND 40),
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sandbox_g4_acks_org_idx ON sandbox_g4_acks (org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sandbox_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id    uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  snapshot_id   uuid NOT NULL REFERENCES snapshots (id) ON DELETE CASCADE,
  stack         text NOT NULL CHECK (stack IN ('node-npm', 'node-pnpm', 'python-pytest')),
  phases        text[] NOT NULL CHECK (cardinality(phases) BETWEEN 1 AND 3
                                       AND phases <@ ARRAY['install', 'build', 'test']::text[]),
  allow_registry_proxy boolean NOT NULL DEFAULT false,
  -- The G4 reference and flag state in force when the run was requested (evidence for the audit trail).
  g4_report_ref text NOT NULL,
  requested_by  uuid NOT NULL,
  requested_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sandbox_runs_org_project_idx ON sandbox_runs (org_id, project_id, requested_at DESC);

CREATE TABLE IF NOT EXISTS sandbox_run_events (
  id        bigserial PRIMARY KEY,
  org_id    uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  run_id    uuid NOT NULL REFERENCES sandbox_runs (id) ON DELETE CASCADE,
  status    text NOT NULL CHECK (status IN
              ('queued', 'running', 'completed', 'failed_phase', 'timed_out', 'policy_violation', 'refused', 'error')),
  -- Reason code only (e.g. 'gate_closed', 'flag_off'); never free text.
  reason    text CHECK (reason IS NULL OR reason ~ '^[a-z0-9_]{1,60}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sandbox_run_events_run_idx ON sandbox_run_events (run_id, id DESC);

CREATE TABLE IF NOT EXISTS sandbox_run_results (
  run_id       uuid PRIMARY KEY REFERENCES sandbox_runs (id) ON DELETE CASCADE,
  org_id       uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  runtime      text NOT NULL CHECK (runtime IN ('docker', 'gvisor', 'firecracker')),
  runtime_image_digest text CHECK (runtime_image_digest IS NULL OR char_length(runtime_image_digest) <= 200),
  -- Validated by the API (zod SandboxResultRequestSchema) before insert; bounded here as a second line.
  phases       jsonb NOT NULL CHECK (jsonb_typeof(phases) = 'array' AND pg_column_size(phases) <= 80000),
  tests        jsonb CHECK (tests IS NULL OR pg_column_size(tests) <= 20000),
  coverage     jsonb CHECK (coverage IS NULL OR pg_column_size(coverage) <= 2000),
  notes        text[] NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sandbox_run_results_org_idx ON sandbox_run_results (org_id);

-- Guard: parents must be visible to the caller and of the same org (a plain FK runs as table owner and
-- would not catch org B pointing at org A's rows). One generic trigger per child table.
CREATE OR REPLACE FUNCTION sandbox_runs_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = NEW.project_id AND p.org_id = NEW.org_id)
     OR NOT EXISTS (SELECT 1 FROM snapshots s WHERE s.id = NEW.snapshot_id AND s.org_id = NEW.org_id
                    AND s.project_id = NEW.project_id) THEN
    RAISE EXCEPTION 'project_id and snapshot_id must reference rows of the same org and project'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sandbox_runs_parent_check ON sandbox_runs;
CREATE TRIGGER sandbox_runs_parent_check BEFORE INSERT ON sandbox_runs
  FOR EACH ROW EXECUTE FUNCTION sandbox_runs_check_parent();

CREATE OR REPLACE FUNCTION sandbox_child_check_run() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM sandbox_runs r WHERE r.id = NEW.run_id AND r.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'run_id must reference a sandbox run of the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sandbox_run_events_run_check ON sandbox_run_events;
CREATE TRIGGER sandbox_run_events_run_check BEFORE INSERT ON sandbox_run_events
  FOR EACH ROW EXECUTE FUNCTION sandbox_child_check_run();
DROP TRIGGER IF EXISTS sandbox_run_results_run_check ON sandbox_run_results;
CREATE TRIGGER sandbox_run_results_run_check BEFORE INSERT ON sandbox_run_results
  FOR EACH ROW EXECUTE FUNCTION sandbox_child_check_run();

-- ------------------------------------------------------------- RLS + grants (all append-only)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sandbox_optins', 'sandbox_g4_acks', 'sandbox_runs', 'sandbox_run_events', 'sandbox_run_results']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM audit_app', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO audit_app', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I TO audit_app
      USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
      WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)$p$, t);
    EXECUTE format('DROP POLICY IF EXISTS migrator_all ON %I', t);
    EXECUTE format('CREATE POLICY migrator_all ON %I TO audit_migrator USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
-- bigserial sequence for sandbox_run_events
GRANT USAGE, SELECT ON SEQUENCE sandbox_run_events_id_seq TO audit_app;

COMMIT;
