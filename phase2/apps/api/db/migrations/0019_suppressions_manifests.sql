-- 0019_suppressions_manifests.sql
-- Phase 2, workstream D:
--   suppressions       : accepted-risk rules created by people (per finding fingerprint, or per
--                        rule inside a path glob). Never deleted; expiry is evaluated at READ time.
--   snapshot_manifests : pointer to the per-snapshot file list (path, sha256, size) written by
--                        ingestion, used for the snapshot diff and incremental scans.
-- Same RLS shape as 0006/0009 (ENABLE + FORCE, USING + WITH CHECK on app.current_org_id).
-- Requires 0006 (projects, snapshots), 0010 (findings fingerprint format) and the audit_log table.
BEGIN;

-- ------------------------------------------------------------- suppressions
CREATE TABLE IF NOT EXISTS suppressions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id  uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  scope       text NOT NULL CHECK (scope IN ('finding', 'rule_in_path')),
  -- sha256 hex from fingerprintFinding() (same format as findings.fingerprint, 0010).
  fingerprint text CHECK (fingerprint IS NULL OR fingerprint ~ '^[0-9a-f]{64}$'),
  rule_id     text CHECK (rule_id IS NULL OR char_length(rule_id) BETWEEN 1 AND 300),
  -- Only '*' and '**' wildcards are meaningful; the API validates the full grammar. The DB is a
  -- second line of defence: bounded length, no parent traversal, no backslash or control chars.
  path_glob   text CHECK (path_glob IS NULL OR (
                char_length(path_glob) BETWEEN 1 AND 200
                AND position('..' in path_glob) = 0
                AND path_glob !~ '[\\[:cntrl:]]')),
  -- The reason is mandatory by contract (min 10 chars after trimming); it is shown in the UI as
  -- plain text and copied into the finding event when a suppression is applied.
  reason      text NOT NULL CHECK (char_length(btrim(reason)) >= 10 AND char_length(reason) <= 2000),
  expires_at  timestamptz,
  -- users.id of the creator. No FK on purpose: users is a global table not reachable by
  -- audit_app, and an account deletion must never cascade into (or be blocked by) the audit trail
  -- of why a risk was accepted. The API sets it from the session, never from the request body.
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- Shape per scope: a finding suppression names exactly one fingerprint; a rule-in-path
  -- suppression names a rule and a path glob and MUST expire (a blanket rule never lives forever).
  CONSTRAINT suppressions_scope_shape CHECK (
    (scope = 'finding'      AND fingerprint IS NOT NULL AND rule_id IS NULL AND path_glob IS NULL)
    OR
    (scope = 'rule_in_path' AND fingerprint IS NULL AND rule_id IS NOT NULL
                            AND path_glob IS NOT NULL AND expires_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS suppressions_org_project_idx
  ON suppressions (org_id, project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS suppressions_project_fingerprint_idx
  ON suppressions (project_id, fingerprint) WHERE fingerprint IS NOT NULL;
CREATE INDEX IF NOT EXISTS suppressions_project_rule_idx
  ON suppressions (project_id, rule_id) WHERE rule_id IS NOT NULL;

-- Guard: project must be visible to the caller (RLS hides other tenants) and of the same org.
-- A plain FK is checked as the table owner and would not catch org B pointing at org A's project.
CREATE OR REPLACE FUNCTION suppressions_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = NEW.project_id AND p.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'project_id must reference a project of the same org'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS suppressions_parent_check ON suppressions;
CREATE TRIGGER suppressions_parent_check
  BEFORE INSERT ON suppressions
  FOR EACH ROW EXECUTE FUNCTION suppressions_check_parent();

-- Guard: the only permitted UPDATE is to END a suppression early (this is how "revoke" works,
-- since rows are never deleted). expires_at may only move earlier, never later and never to
-- NULL, so a suppression cannot be silently extended or made permanent after the fact.
-- Column-level GRANT below already limits the writable column; the trigger limits the VALUE.
CREATE OR REPLACE FUNCTION suppressions_guard_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.expires_at IS NULL THEN
    RAISE EXCEPTION 'suppressions.expires_at cannot be cleared' USING ERRCODE = '23514';
  END IF;
  IF OLD.expires_at IS NOT NULL AND NEW.expires_at > OLD.expires_at THEN
    RAISE EXCEPTION 'suppressions.expires_at can only be moved earlier' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS suppressions_guard ON suppressions;
CREATE TRIGGER suppressions_guard
  BEFORE UPDATE ON suppressions
  FOR EACH ROW EXECUTE FUNCTION suppressions_guard_update();

-- -------------------------------------------------------- snapshot_manifests
-- One row per snapshot. The file list itself (JSON lines or JSON array of {path, sha256, size})
-- lives in object storage; only its key and count are stored here. The API takes the key from
-- this table, never from user input.
CREATE TABLE IF NOT EXISTS snapshot_manifests (
  snapshot_id      uuid PRIMARY KEY REFERENCES snapshots (id) ON DELETE CASCADE,
  org_id           uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- Must live under this org's own prefix (same convention as snapshots.object_key).
  files_object_key text NOT NULL
                     CHECK (char_length(files_object_key) <= 1000
                            AND files_object_key LIKE 'tenants/' || org_id::text || '/%'
                            AND position('..' in files_object_key) = 0),
  file_count       integer NOT NULL CHECK (file_count >= 0),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS snapshot_manifests_org_idx ON snapshot_manifests (org_id);

-- Guard: snapshot must be visible to the caller and of the same org.
CREATE OR REPLACE FUNCTION snapshot_manifests_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM snapshots s WHERE s.id = NEW.snapshot_id AND s.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'snapshot_id must reference a snapshot of the same org'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS snapshot_manifests_parent_check ON snapshot_manifests;
CREATE TRIGGER snapshot_manifests_parent_check
  BEFORE INSERT ON snapshot_manifests
  FOR EACH ROW EXECUTE FUNCTION snapshot_manifests_check_parent();

-- ------------------------------------------------------------- RLS + grants
-- suppressions: SELECT, INSERT, and UPDATE of expires_at only. No DELETE.
ALTER TABLE suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppressions FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON suppressions FROM audit_app;
GRANT SELECT, INSERT ON suppressions TO audit_app;
GRANT UPDATE (expires_at) ON suppressions TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON suppressions;
CREATE POLICY tenant_isolation ON suppressions TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON suppressions;
CREATE POLICY migrator_all ON suppressions TO audit_migrator USING (true) WITH CHECK (true);

-- snapshot_manifests (append-only)
ALTER TABLE snapshot_manifests ENABLE ROW LEVEL SECURITY;
ALTER TABLE snapshot_manifests FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON snapshot_manifests FROM audit_app;
GRANT SELECT, INSERT ON snapshot_manifests TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON snapshot_manifests;
CREATE POLICY tenant_isolation ON snapshot_manifests TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON snapshot_manifests;
CREATE POLICY migrator_all ON snapshot_manifests TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
