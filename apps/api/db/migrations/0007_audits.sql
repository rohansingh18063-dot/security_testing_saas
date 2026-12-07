-- 0007_audits.sql
-- Sprint 3: audit engine tables (policies, snapshot detections, audits, per-module
-- rows, append-only event log), transition guard triggers, and two read-only
-- cross-tenant maintenance functions for the stale-module / overdue-audit sweeper.
-- Same RLS shape as 0003 / 0006.
BEGIN;

-- ----------------------------------------------------------- org_policies
-- One row per org. Defaults are the restrictive ones (Mode B and live scans off).
CREATE TABLE IF NOT EXISTS org_policies (
  org_id                 uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  mode_b_enabled         boolean NOT NULL DEFAULT false,
  live_scans_enabled     boolean NOT NULL DEFAULT false,
  llm_policy             text NOT NULL DEFAULT 'zdr_only'
                         CHECK (llm_policy IN ('disabled', 'zdr_only', 'redacted', 'allow_all')),
  monthly_ai_budget_cents integer CHECK (monthly_ai_budget_cents IS NULL OR monthly_ai_budget_cents >= 0),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS org_policies_set_updated_at ON org_policies;
CREATE TRIGGER org_policies_set_updated_at BEFORE UPDATE ON org_policies
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Orgs created before this migration get the default row.
INSERT INTO org_policies (org_id)
SELECT o.id FROM organizations o
ON CONFLICT (org_id) DO NOTHING;

-- -------------------------------------------------- snapshot_detections
-- Result of stack detection for a snapshot. Immutable: SELECT and INSERT only.
CREATE TABLE IF NOT EXISTS snapshot_detections (
  snapshot_id      uuid PRIMARY KEY REFERENCES snapshots (id) ON DELETE CASCADE,
  org_id           uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  detector_version text NOT NULL,
  detected         jsonb NOT NULL,            -- DetectionResult
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS snapshot_detections_org_idx ON snapshot_detections (org_id);

-- ----------------------------------------------------------------- audits
CREATE TABLE IF NOT EXISTS audits (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id       uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  snapshot_id      uuid NOT NULL REFERENCES snapshots (id) ON DELETE CASCADE,
  created_by       uuid REFERENCES users (id) ON DELETE SET NULL,
  profile          text NOT NULL CHECK (profile IN ('quick', 'standard', 'deep', 'custom')),
  status           text NOT NULL DEFAULT 'created'
                   CHECK (status IN ('created', 'queued', 'running', 'completed',
                                     'completed_partial', 'failed', 'cancelled')),
  cancel_requested boolean NOT NULL DEFAULT false,
  plan             jsonb NOT NULL,            -- AuditPlan computed server-side
  error_message    text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  queued_at        timestamptz,
  started_at       timestamptz,
  finished_at      timestamptz,
  deadline_at      timestamptz
);
CREATE INDEX IF NOT EXISTS audits_org_project_created_idx
  ON audits (org_id, project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audits_org_created_idx
  ON audits (org_id, created_at DESC);
-- Sweeper: only non-terminal audits with a deadline.
CREATE INDEX IF NOT EXISTS audits_open_deadline_idx
  ON audits (deadline_at)
  WHERE status IN ('created', 'queued', 'running') AND deadline_at IS NOT NULL;

-- ------------------------------------------------------------ audit_modules
CREATE TABLE IF NOT EXISTS audit_modules (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id       uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  module_id      text NOT NULL,
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'running', 'completed', 'not_assessed',
                                   'not_applicable', 'error', 'skipped', 'cancelled')),
  reason_code    text,
  reason         text,
  attempts       integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  error_kind     text CHECK (error_kind IS NULL OR error_kind IN ('infra', 'tool', 'timeout')),
  error_message  text,
  result_summary jsonb,
  started_at     timestamptz,
  finished_at    timestamptz,
  heartbeat_at   timestamptz,
  UNIQUE (audit_id, module_id)
);
CREATE INDEX IF NOT EXISTS audit_modules_org_audit_idx ON audit_modules (org_id, audit_id);
-- Sweeper: only running modules.
CREATE INDEX IF NOT EXISTS audit_modules_running_heartbeat_idx
  ON audit_modules (heartbeat_at) WHERE status = 'running';

-- ------------------------------------------------------------ audit_events
-- Append-only: SELECT and INSERT only; seq is assigned by the app under a row lock
-- on the parent audit, and unique (audit_id, seq) backstops it.
CREATE TABLE IF NOT EXISTS audit_events (
  id         bigserial PRIMARY KEY,
  org_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id   uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  seq        integer NOT NULL CHECK (seq >= 1),
  type       text NOT NULL,
  payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (audit_id, seq)
);
CREATE INDEX IF NOT EXISTS audit_events_org_audit_idx ON audit_events (org_id, audit_id);

-- ------------------------------------------------------ guard: audits INSERT
-- The snapshot must belong to the same org and project as the audit. Runs as the
-- caller (SECURITY INVOKER), so RLS hides other tenants' snapshots and projects
-- (a plain FK is checked as the table owner and would not catch this).
CREATE OR REPLACE FUNCTION audits_check_snapshot() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM snapshots s
     WHERE s.id = NEW.snapshot_id AND s.org_id = NEW.org_id AND s.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'snapshot_id must reference a snapshot of the same org and project'
      USING ERRCODE = '23503';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM projects p WHERE p.id = NEW.project_id AND p.org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'project_id must reference a project of the same org'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS audits_snapshot_check ON audits;
CREATE TRIGGER audits_snapshot_check
  BEFORE INSERT ON audits
  FOR EACH ROW EXECUTE FUNCTION audits_check_snapshot();

-- ----------------------------------------------- guard: transition tables
-- These mirror canTransitionAudit / canTransitionModule in @audit/shared exactly.
-- A no-op status (from = to) is allowed on non-terminal rows so that other columns
-- (cancel_requested, heartbeat_at, attempts, ...) can be updated; terminal rows
-- reject every UPDATE.

-- Audit: created -> queued | cancelled
--        queued  -> running | cancelled | failed
--        running -> completed | completed_partial | failed | cancelled
--        completed | completed_partial | failed | cancelled: immutable
CREATE OR REPLACE FUNCTION audit_transition_allowed(p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE p_from
    WHEN 'created' THEN p_to IN ('queued', 'cancelled')
    WHEN 'queued'  THEN p_to IN ('running', 'cancelled', 'failed')
    WHEN 'running' THEN p_to IN ('completed', 'completed_partial', 'failed', 'cancelled')
    ELSE false
  END
$$;

-- Module: pending -> running | completed | not_assessed | not_applicable | error | skipped | cancelled
--         running -> completed | not_assessed | not_applicable | error | skipped | cancelled
--                    | pending (retry only)
--         terminal: immutable
CREATE OR REPLACE FUNCTION audit_module_transition_allowed(p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE p_from
    WHEN 'pending' THEN p_to IN ('running', 'completed', 'not_assessed', 'not_applicable',
                                 'error', 'skipped', 'cancelled')
    WHEN 'running' THEN p_to IN ('pending', 'completed', 'not_assessed', 'not_applicable',
                                 'error', 'skipped', 'cancelled')
    ELSE false
  END
$$;

CREATE OR REPLACE FUNCTION audits_guard_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.snapshot_id IS DISTINCT FROM OLD.snapshot_id THEN
    RAISE EXCEPTION 'audits.org_id, project_id and snapshot_id are immutable'
      USING ERRCODE = '23514';
  END IF;
  IF OLD.status IN ('completed', 'completed_partial', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'audit % is % (terminal) and cannot be modified', OLD.id, OLD.status
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT audit_transition_allowed(OLD.status, NEW.status) THEN
    RAISE EXCEPTION 'illegal audit transition % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS audits_guard ON audits;
CREATE TRIGGER audits_guard
  BEFORE UPDATE ON audits
  FOR EACH ROW EXECUTE FUNCTION audits_guard_update();

CREATE OR REPLACE FUNCTION audit_modules_guard_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.audit_id IS DISTINCT FROM OLD.audit_id
     OR NEW.module_id IS DISTINCT FROM OLD.module_id THEN
    RAISE EXCEPTION 'audit_modules.org_id, audit_id and module_id are immutable'
      USING ERRCODE = '23514';
  END IF;
  IF OLD.status IN ('completed', 'not_assessed', 'not_applicable', 'error', 'skipped', 'cancelled') THEN
    RAISE EXCEPTION 'audit module % is % (terminal) and cannot be modified', OLD.id, OLD.status
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT audit_module_transition_allowed(OLD.status, NEW.status) THEN
    RAISE EXCEPTION 'illegal audit module transition % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS audit_modules_guard ON audit_modules;
CREATE TRIGGER audit_modules_guard
  BEFORE UPDATE ON audit_modules
  FOR EACH ROW EXECUTE FUNCTION audit_modules_guard_update();

-- ------------------------------------- guard: child rows of an audit (INSERT)
-- A plain FK is checked as the table owner, so org B could attach a row labelled with its own
-- org_id to org A's audit. These triggers run as the caller (SECURITY INVOKER): RLS hides other
-- tenants' audits, so the parent must be visible and belong to the same org.
CREATE OR REPLACE FUNCTION audit_child_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM audits a WHERE a.id = NEW.audit_id AND a.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'audit_id must reference an audit of the same org'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS audit_modules_parent_check ON audit_modules;
CREATE TRIGGER audit_modules_parent_check
  BEFORE INSERT ON audit_modules
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();
DROP TRIGGER IF EXISTS audit_events_parent_check ON audit_events;
CREATE TRIGGER audit_events_parent_check
  BEFORE INSERT ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();

-- ------------------------------------------------------------- RLS + grants
-- org_policies
ALTER TABLE org_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_policies FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON org_policies FROM audit_app;
GRANT SELECT, INSERT, UPDATE ON org_policies TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON org_policies;
CREATE POLICY tenant_isolation ON org_policies TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON org_policies;
CREATE POLICY migrator_all ON org_policies TO audit_migrator USING (true) WITH CHECK (true);

-- snapshot_detections
ALTER TABLE snapshot_detections ENABLE ROW LEVEL SECURITY;
ALTER TABLE snapshot_detections FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON snapshot_detections FROM audit_app;
GRANT SELECT, INSERT ON snapshot_detections TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON snapshot_detections;
CREATE POLICY tenant_isolation ON snapshot_detections TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON snapshot_detections;
CREATE POLICY migrator_all ON snapshot_detections TO audit_migrator USING (true) WITH CHECK (true);

-- audits
ALTER TABLE audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE audits FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON audits FROM audit_app;
GRANT SELECT, INSERT, UPDATE ON audits TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON audits;
CREATE POLICY tenant_isolation ON audits TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON audits;
CREATE POLICY migrator_all ON audits TO audit_migrator USING (true) WITH CHECK (true);

-- audit_modules
ALTER TABLE audit_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_modules FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON audit_modules FROM audit_app;
GRANT SELECT, INSERT, UPDATE ON audit_modules TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON audit_modules;
CREATE POLICY tenant_isolation ON audit_modules TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON audit_modules;
CREATE POLICY migrator_all ON audit_modules TO audit_migrator USING (true) WITH CHECK (true);

-- audit_events (append-only)
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON audit_events FROM audit_app;
GRANT SELECT, INSERT ON audit_events TO audit_app;
GRANT USAGE ON SEQUENCE audit_events_id_seq TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON audit_events;
CREATE POLICY tenant_isolation ON audit_events TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON audit_events;
CREATE POLICY migrator_all ON audit_events TO audit_migrator USING (true) WITH CHECK (true);

-- The pure transition helpers carry no data; keep them off PUBLIC like other functions.
REVOKE ALL ON FUNCTION audit_transition_allowed(text, text)        FROM PUBLIC;
REVOKE ALL ON FUNCTION audit_module_transition_allowed(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION audit_transition_allowed(text, text)        TO audit_app;
GRANT EXECUTE ON FUNCTION audit_module_transition_allowed(text, text) TO audit_app;

-- ------------------------------------------------ auth_create_account update
-- Identical to 0004 plus the default org_policies row. CREATE OR REPLACE keeps the
-- existing owner and grants (re-stated below for clarity).
CREATE OR REPLACE FUNCTION auth_create_account(
  p_email         text,
  p_password_hash text,
  p_org_name      text
) RETURNS TABLE (user_id uuid, org_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_email   text := lower(btrim(p_email));
  v_name    text := btrim(p_org_name);
  v_user_id uuid := gen_random_uuid();
  v_org_id  uuid := gen_random_uuid();
  v_slug    text;
BEGIN
  IF v_email IS NULL OR position('@' in v_email) <= 1 OR length(v_email) > 254 THEN
    RAISE EXCEPTION 'invalid_email' USING ERRCODE = '22023';
  END IF;
  IF p_password_hash IS NULL OR length(p_password_hash) = 0 THEN
    RAISE EXCEPTION 'invalid_password_hash' USING ERRCODE = '22023';
  END IF;
  IF v_name IS NULL OR length(v_name) < 2 OR length(v_name) > 80 THEN
    RAISE EXCEPTION 'invalid_org_name' USING ERRCODE = '22023';
  END IF;

  -- Slug: readable prefix + 8 hex chars of the org id (keeps it unique).
  v_slug := btrim(left(regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'), 40), '-');
  IF v_slug = '' THEN v_slug := 'org'; END IF;
  v_slug := v_slug || '-' || substr(replace(v_org_id::text, '-', ''), 1, 8);

  BEGIN
    INSERT INTO public.users AS u (id, email, password_hash)
    VALUES (v_user_id, v_email, p_password_hash);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'email_already_registered' USING ERRCODE = '23505';
  END;

  INSERT INTO public.organizations AS o (id, name, slug)
  VALUES (v_org_id, v_name, v_slug);

  INSERT INTO public.org_members AS m (org_id, user_id, role)
  VALUES (v_org_id, v_user_id, 'owner');

  -- New in 0007: default (restrictive) policy row for the org.
  INSERT INTO public.org_policies AS pol (org_id) VALUES (v_org_id);

  INSERT INTO public.audit_log AS a
    (org_id, actor_user_id, actor_type, action, resource_type, resource_id)
  VALUES (v_org_id, v_user_id, 'user', 'auth.signup', 'user', v_user_id);

  RETURN QUERY SELECT v_user_id, v_org_id;
END;
$$;
REVOKE ALL ON FUNCTION auth_create_account(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_create_account(text, text, text) TO audit_app;

-- ------------------------------------- cross-tenant maintenance (read-only)
-- Used by the sweeper, which has no tenant context. SECURITY DEFINER runs as
-- audit_migrator, whose migrator_all policies see every org. They return only ids
-- and never modify data; the sweeper then acts per org through withTenant.
CREATE OR REPLACE FUNCTION audit_find_stale_modules(p_heartbeat_timeout_seconds integer)
RETURNS TABLE (org_id uuid, audit_id uuid, module_id text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  IF p_heartbeat_timeout_seconds IS NULL OR p_heartbeat_timeout_seconds <= 0 THEN
    RAISE EXCEPTION 'invalid_timeout' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT m.org_id, m.audit_id, m.module_id
    FROM public.audit_modules m
   WHERE m.status = 'running'
     -- a module that never sent a heartbeat is measured from its start time
     AND coalesce(m.heartbeat_at, m.started_at, '-infinity'::timestamptz)
         < now() - make_interval(secs => p_heartbeat_timeout_seconds);
END;
$$;

CREATE OR REPLACE FUNCTION audit_find_overdue_audits()
RETURNS TABLE (org_id uuid, audit_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT a.org_id, a.id
    FROM public.audits a
   WHERE a.status IN ('created', 'queued', 'running')
     AND a.deadline_at IS NOT NULL
     AND a.deadline_at < now();
END;
$$;

REVOKE ALL ON FUNCTION audit_find_stale_modules(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION audit_find_overdue_audits()       FROM PUBLIC;
GRANT EXECUTE ON FUNCTION audit_find_stale_modules(integer) TO audit_app;
GRANT EXECUTE ON FUNCTION audit_find_overdue_audits()       TO audit_app;

COMMIT;
