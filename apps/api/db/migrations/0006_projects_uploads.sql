-- 0006_projects_uploads.sql
-- Sprint 2: extend projects, add uploads and snapshots (safe ZIP ingestion).
-- Same RLS shape as 0003. audit_action values are free text, so no audit_log change.
BEGIN;

-- ------------------------------------------------------- projects (extend)
ALTER TABLE projects ADD COLUMN IF NOT EXISTS description      text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS last_snapshot_id uuid;  -- FK added below

-- 0002 called this default_branch; the contract name is main_branch. Nothing
-- reads default_branch yet, so rename (guarded so a re-run is a no-op).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema()
               AND table_name = 'projects' AND column_name = 'default_branch')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = current_schema()
                       AND table_name = 'projects' AND column_name = 'main_branch') THEN
    ALTER TABLE projects RENAME COLUMN default_branch TO main_branch;
  END IF;
END
$$;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS main_branch text;

-- source_type already has CHECK (github|zip); Sprint 2 projects are ZIP by default.
ALTER TABLE projects ALTER COLUMN source_type SET DEFAULT 'zip';

-- detected_stack becomes a JSON array (list of detected technologies).
ALTER TABLE projects ALTER COLUMN detected_stack SET DEFAULT '[]'::jsonb;
UPDATE projects SET detected_stack = '[]'::jsonb WHERE detected_stack = '{}'::jsonb;

-- Names are unique per org case-insensitively, and an archived project frees its
-- name. Replaces the plain UNIQUE (org_id, name) from 0002.
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_org_id_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS projects_org_lower_name_uq
  ON projects (org_id, lower(name)) WHERE archived_at IS NULL;

-- --------------------------------------------------------------- uploads
CREATE TABLE IF NOT EXISTS uploads (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id        uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  created_by        uuid REFERENCES users (id) ON DELETE SET NULL,
  status            text NOT NULL DEFAULT 'uploading'
                    CHECK (status IN ('uploading', 'uploaded', 'validating', 'accepted', 'rejected', 'error')),
  original_filename text NOT NULL,
  size_bytes        bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  sha256            bytea CHECK (sha256 IS NULL OR octet_length(sha256) = 32),
  object_key        text NOT NULL,           -- tenants/{orgId}/uploads/{uploadId}.zip in bucket 'uploads'
  rejection_code    text,
  rejection_detail  text,
  manifest          jsonb,                   -- IngestManifest from the validator
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS uploads_org_project_created_idx
  ON uploads (org_id, project_id, created_at DESC);

-- ------------------------------------------------------------- snapshots
-- Immutable once written: the app gets SELECT and INSERT only.
CREATE TABLE IF NOT EXISTS snapshots (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id   uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  upload_id    uuid NOT NULL UNIQUE REFERENCES uploads (id) ON DELETE CASCADE,
  content_hash bytea NOT NULL CHECK (octet_length(content_hash) = 32),
  file_count   integer NOT NULL CHECK (file_count >= 0),
  total_bytes  bigint NOT NULL CHECK (total_bytes >= 0),
  object_key   text NOT NULL,                -- tenants/{orgId}/snapshots/{uuid}.tar.gz in bucket 'workspaces'
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS snapshots_org_project_created_idx
  ON snapshots (org_id, project_id, created_at DESC);

-- projects.last_snapshot_id -> snapshots (added now that the table exists).
-- Not VALID-checked against org here; the app sets it inside a tenant transaction.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projects_last_snapshot_fk') THEN
    ALTER TABLE projects
      ADD CONSTRAINT projects_last_snapshot_fk
      FOREIGN KEY (last_snapshot_id) REFERENCES snapshots (id) ON DELETE SET NULL;
  END IF;
END
$$;

-- Postgres checks FK targets as the table owner (bypassing RLS), so the plain FK above would let
-- org A point last_snapshot_id at org B's snapshot. This trigger runs as the caller (SECURITY
-- INVOKER), so RLS on snapshots hides other orgs' rows and the same-org check holds.
CREATE OR REPLACE FUNCTION projects_check_last_snapshot() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.last_snapshot_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM snapshots s
     WHERE s.id = NEW.last_snapshot_id AND s.org_id = NEW.org_id AND s.project_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'last_snapshot_id must reference a snapshot of the same org and project'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS projects_last_snapshot_check ON projects;
CREATE TRIGGER projects_last_snapshot_check
  BEFORE INSERT OR UPDATE OF last_snapshot_id ON projects
  FOR EACH ROW EXECUTE FUNCTION projects_check_last_snapshot();

DROP TRIGGER IF EXISTS uploads_set_updated_at ON uploads;
CREATE TRIGGER uploads_set_updated_at BEFORE UPDATE ON uploads
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------ RLS: uploads
ALTER TABLE uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE uploads FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON uploads FROM audit_app;
GRANT SELECT, INSERT, UPDATE ON uploads TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON uploads;
CREATE POLICY tenant_isolation ON uploads TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON uploads;
CREATE POLICY migrator_all ON uploads TO audit_migrator USING (true) WITH CHECK (true);

-- --------------------------------------------------------- RLS: snapshots
ALTER TABLE snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE snapshots FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON snapshots FROM audit_app;
GRANT SELECT, INSERT ON snapshots TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON snapshots;
CREATE POLICY tenant_isolation ON snapshots TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON snapshots;
CREATE POLICY migrator_all ON snapshots TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
