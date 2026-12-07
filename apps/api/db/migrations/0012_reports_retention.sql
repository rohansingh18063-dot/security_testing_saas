-- 0012_reports_retention.sql
-- Workstream F: reports, retention and source deletion.
--   1. reports           reference to a generated report object in S3. SELECT/INSERT only.
--   2. org_policies      + source_retention_days, report_retention_days (with CHECKs).
--   3. snapshots/uploads + object_deleted_at, set when the raw source object was deleted.
--                        audit_app gets a COLUMN-LEVEL UPDATE on that column only.
--   4. source_deletions  deletion requests (queue 'deletion'); UPDATE limited to
--                        status, error, finished_at.
-- audit_log: RLS and grants are unchanged. Its (org_id, created_at DESC) index already exists
-- from 0002 (audit_log_org_created_idx); the IF NOT EXISTS statement below is a no-op there and
-- only guards against that index having been dropped by hand.
-- Same RLS shape as 0003 / 0006 / 0007 / 0009 / 0010.
BEGIN;

-- ------------------------------------------------------------------- reports
-- The object lives in the reports bucket; only key, size and hash are stored. The download
-- endpoint reads object_key from this table and never from user input.
CREATE TABLE IF NOT EXISTS reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id      uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  format        text NOT NULL CHECK (format IN ('html', 'json', 'csv')),
  object_key    text NOT NULL CHECK (length(object_key) > 0),
  size_bytes    bigint NOT NULL CHECK (size_bytes >= 0 AND size_bytes <= 52428800),
  sha256        bytea NOT NULL CHECK (octet_length(sha256) = 32),
  manifest_hash text NOT NULL CHECK (manifest_hash ~ '^[0-9a-f]{64}$'),
  -- No FK to users: users is a global table that audit_app cannot read (same as audit_log).
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS reports_org_created_idx
  ON reports (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reports_org_audit_idx
  ON reports (org_id, audit_id);
-- Retention sweep: find expired reports without scanning the whole table.
CREATE INDEX IF NOT EXISTS reports_expires_idx
  ON reports (expires_at);

-- ------------------------------------------------------------- org_policies
-- Existing rows take the defaults (30 / 90 days). 0 days for the source = delete the raw
-- source as soon as an audit finishes. Reports must be kept at least one day.
ALTER TABLE org_policies
  ADD COLUMN IF NOT EXISTS source_retention_days integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS report_retention_days integer NOT NULL DEFAULT 90;
-- Named CHECKs added separately so re-running the file does not fail (ADD COLUMN IF NOT
-- EXISTS with inline CHECK would be skipped as a whole, which is fine, but a named
-- constraint makes the rule explicit and droppable).
ALTER TABLE org_policies DROP CONSTRAINT IF EXISTS org_policies_source_retention_days_check;
ALTER TABLE org_policies ADD CONSTRAINT org_policies_source_retention_days_check
  CHECK (source_retention_days >= 0);
ALTER TABLE org_policies DROP CONSTRAINT IF EXISTS org_policies_report_retention_days_check;
ALTER TABLE org_policies ADD CONSTRAINT org_policies_report_retention_days_check
  CHECK (report_retention_days >= 1);
-- Grants unchanged: 0007 already gives audit_app table-level SELECT, INSERT, UPDATE.

-- ------------------------------------- snapshots / uploads: object_deleted_at
-- NULL = the raw source object still exists (or was never deleted). Set by the API when the
-- deletion worker reports success; the row itself stays (hashes and manifests are evidence).
ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS object_deleted_at timestamptz;
ALTER TABLE uploads   ADD COLUMN IF NOT EXISTS object_deleted_at timestamptz;
CREATE INDEX IF NOT EXISTS snapshots_org_project_not_deleted_idx
  ON snapshots (org_id, project_id) WHERE object_deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS uploads_org_project_not_deleted_idx
  ON uploads (org_id, project_id) WHERE object_deleted_at IS NULL;

-- snapshots has no UPDATE grant today (immutable); this opens exactly one column.
GRANT UPDATE (object_deleted_at) ON snapshots TO audit_app;
-- uploads: 0006 already grants table-level UPDATE (status, manifest, ... change during the
-- upload flow), so this column grant is redundant there. It is stated anyway so the intent
-- survives if the broad grant is ever narrowed. Narrowing it is NOT done here: it would
-- break the existing upload flow.
GRANT UPDATE (object_deleted_at) ON uploads TO audit_app;

-- Once set, object_deleted_at is never cleared or moved (it records when the object went).
-- A snapshot row's other columns stay immutable through the missing column grant.
CREATE OR REPLACE FUNCTION object_deleted_at_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.object_deleted_at IS NOT NULL
     AND NEW.object_deleted_at IS DISTINCT FROM OLD.object_deleted_at THEN
    RAISE EXCEPTION 'object_deleted_at cannot be changed once set'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS snapshots_object_deleted_at_guard ON snapshots;
CREATE TRIGGER snapshots_object_deleted_at_guard
  BEFORE UPDATE OF object_deleted_at ON snapshots
  FOR EACH ROW EXECUTE FUNCTION object_deleted_at_guard();
DROP TRIGGER IF EXISTS uploads_object_deleted_at_guard ON uploads;
CREATE TRIGGER uploads_object_deleted_at_guard
  BEFORE UPDATE OF object_deleted_at ON uploads
  FOR EACH ROW EXECUTE FUNCTION object_deleted_at_guard();

-- --------------------------------------------------------- source_deletions
CREATE TABLE IF NOT EXISTS source_deletions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id   uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  -- NULL when the retention sweeper (no user) requested it. No FK to users (see reports).
  requested_by uuid,
  status       text NOT NULL DEFAULT 'queued'
               CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  -- finished_at is set exactly for the terminal states.
  CHECK ((status IN ('completed', 'failed')) = (finished_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS source_deletions_org_project_idx
  ON source_deletions (org_id, project_id, created_at DESC);
-- At most one active (queued/running) deletion per project: a double click or a sweeper run
-- racing a manual request cannot enqueue two jobs. Callers handle 23505 as "already queued".
CREATE UNIQUE INDEX IF NOT EXISTS source_deletions_one_active_idx
  ON source_deletions (project_id) WHERE status IN ('queued', 'running');

-- ------------------------------------------- guards: parent visibility (INSERT)
-- Plain FKs are checked as the table owner (RLS bypassed), so org B could attach rows to org
-- A's audit/project with its own org_id. These SECURITY INVOKER triggers run as the caller:
-- RLS hides other tenants' rows, so the parent must be visible and of the same org.
DROP TRIGGER IF EXISTS reports_check_parent ON reports;
CREATE TRIGGER reports_check_parent
  BEFORE INSERT ON reports
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();  -- from 0007

CREATE OR REPLACE FUNCTION source_deletions_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = NEW.project_id AND p.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'project_id must reference a project of the same org'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS source_deletions_check_parent_trg ON source_deletions;
CREATE TRIGGER source_deletions_check_parent_trg
  BEFORE INSERT ON source_deletions
  FOR EACH ROW EXECUTE FUNCTION source_deletions_check_parent();

-- A new request always starts queued without a finish time or error.
CREATE OR REPLACE FUNCTION source_deletions_guard_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'queued' OR NEW.finished_at IS NOT NULL OR NEW.error IS NOT NULL THEN
    RAISE EXCEPTION 'a new source deletion must be queued with no error and no finished_at'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS source_deletions_guard_insert_trg ON source_deletions;
CREATE TRIGGER source_deletions_guard_insert_trg
  BEFORE INSERT ON source_deletions
  FOR EACH ROW EXECUTE FUNCTION source_deletions_guard_insert();

-- ----------------------------------------------- guard: status transitions (UPDATE)
--   queued -> running | completed | failed   (a retry may report a result directly)
--   running -> completed | failed | queued   (queued = job handed back for retry)
--   failed -> queued                          (a retry after a failure)
--   completed is terminal.
-- The same status is allowed (error text refresh) except on completed, which is immutable.
CREATE OR REPLACE FUNCTION source_deletions_guard_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.requested_by IS DISTINCT FROM OLD.requested_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'source_deletions identity columns are immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'completed' THEN
    RAISE EXCEPTION 'a completed source deletion is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'queued'  AND NEW.status IN ('running', 'completed', 'failed'))
    OR (OLD.status = 'running' AND NEW.status IN ('completed', 'failed', 'queued'))
    OR (OLD.status = 'failed'  AND NEW.status = 'queued')
  ) THEN
    RAISE EXCEPTION 'illegal source deletion transition % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS source_deletions_guard_update_trg ON source_deletions;
CREATE TRIGGER source_deletions_guard_update_trg
  BEFORE UPDATE ON source_deletions
  FOR EACH ROW EXECUTE FUNCTION source_deletions_guard_update();

-- ------------------------------------------------------------- RLS + grants
-- reports (SELECT/INSERT only: a report is never edited; expiry deletes go through the
-- migrator-owned retention job, not audit_app)
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON reports FROM audit_app;
GRANT SELECT, INSERT ON reports TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON reports;
CREATE POLICY tenant_isolation ON reports TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON reports;
CREATE POLICY migrator_all ON reports TO audit_migrator USING (true) WITH CHECK (true);

-- source_deletions (SELECT, INSERT, column-level UPDATE)
ALTER TABLE source_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_deletions FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON source_deletions FROM audit_app;
GRANT SELECT, INSERT ON source_deletions TO audit_app;
GRANT UPDATE (status, error, finished_at) ON source_deletions TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON source_deletions;
CREATE POLICY tenant_isolation ON source_deletions TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON source_deletions;
CREATE POLICY migrator_all ON source_deletions TO audit_migrator USING (true) WITH CHECK (true);

-- audit_log: policies and grants unchanged (see header). Index guard only.
CREATE INDEX IF NOT EXISTS audit_log_org_created_idx ON audit_log (org_id, created_at DESC);

COMMIT;
