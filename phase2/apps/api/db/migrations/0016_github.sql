-- 0016_github.sql
-- Phase 2 / workstream A: GitHub App integration (read-only repo sync with commit pinning).
--   1. github_installations / github_repos  (tenant tables, normal RLS shape of 0003/0006)
--   2. projects   + github_repo_row_id, auto_sync, default_branch
--   3. snapshots  + commit_sha, branch, history_object_key, history_commit_count; upload_id becomes nullable
--   4. github_webhook_deliveries (NO org_id, NO direct access for audit_app) + 3 SECURITY DEFINER functions
-- Same hardening as 0004/0005/0014/0015: fixed search_path with pg_catalog first, schema-qualified tables,
-- EXECUTE revoked from PUBLIC and granted to audit_app only.
BEGIN;

-- ------------------------------------------------------ github_installations
-- One row per (org, GitHub App installation). No token or key is stored here: installation tokens are minted
-- on demand from the App private key (env), never persisted.
CREATE TABLE IF NOT EXISTS github_installations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id               uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  installation_id      bigint NOT NULL CHECK (installation_id > 0),
  account_login        text NOT NULL CHECK (length(account_login) BETWEEN 1 AND 100),
  account_type         text NOT NULL CHECK (account_type IN ('User', 'Organization')),
  repository_selection text NOT NULL CHECK (repository_selection IN ('all', 'selected')),
  -- Permission levels GitHub reported, e.g. {"contents":"read","metadata":"read","pull_requests":"none"}.
  -- Shown to the user as 'Read only' vs 'Can write branches' (docs/09 4.11); stored as reported, never trusted for authz.
  permissions          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(permissions) = 'object'),
  created_at           timestamptz NOT NULL DEFAULT now(),
  suspended_at         timestamptz,
  UNIQUE (org_id, installation_id)
);
CREATE INDEX IF NOT EXISTS github_installations_installation_idx
  ON github_installations (installation_id);   -- used by github_webhook_find_org (cross-tenant lookup)

-- ----------------------------------------------------------------- github_repos
CREATE TABLE IF NOT EXISTS github_repos (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  installation_row_id uuid NOT NULL REFERENCES github_installations (id) ON DELETE CASCADE,
  github_repo_id      bigint NOT NULL CHECK (github_repo_id > 0),
  full_name           text NOT NULL CHECK (length(full_name) BETWEEN 3 AND 300),
  default_branch      text NOT NULL CHECK (length(default_branch) BETWEEN 1 AND 255),
  private             boolean NOT NULL,
  UNIQUE (org_id, github_repo_id)
);
CREATE INDEX IF NOT EXISTS github_repos_installation_idx ON github_repos (org_id, installation_row_id);

-- Plain FKs are checked as the table owner (RLS bypassed), so org A could reference org B's row. These
-- SECURITY INVOKER triggers run under RLS: the parent must be visible (same tenant) and of the same org.
CREATE OR REPLACE FUNCTION github_repos_check_installation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM github_installations i
     WHERE i.id = NEW.installation_row_id AND i.org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'installation_row_id must reference an installation of the same org'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS github_repos_installation_check ON github_repos;
CREATE TRIGGER github_repos_installation_check
  BEFORE INSERT OR UPDATE OF installation_row_id, org_id ON github_repos
  FOR EACH ROW EXECUTE FUNCTION github_repos_check_installation();

-- ------------------------------------------------------------- projects (extend)
-- NOTE: 0006 RENAMED the original projects.default_branch to main_branch. The contract still asks for a new
-- default_branch column; it is added here (nullable) as the branch Sync uses when none is given. main_branch is
-- left untouched. Both columns are free text.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS github_repo_row_id uuid REFERENCES github_repos (id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS auto_sync          boolean NOT NULL DEFAULT false;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS default_branch     text;

ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_default_branch_len;
ALTER TABLE projects ADD  CONSTRAINT projects_default_branch_len
  CHECK (default_branch IS NULL OR length(default_branch) BETWEEN 1 AND 255);
-- Auto-sync only makes sense for a GitHub project.
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_auto_sync_github_only;
ALTER TABLE projects ADD  CONSTRAINT projects_auto_sync_github_only
  CHECK (NOT auto_sync OR source_type = 'github');

CREATE INDEX IF NOT EXISTS projects_github_repo_idx
  ON projects (org_id, github_repo_row_id) WHERE github_repo_row_id IS NOT NULL;

CREATE OR REPLACE FUNCTION projects_check_github_repo() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.github_repo_row_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM github_repos r
     WHERE r.id = NEW.github_repo_row_id AND r.org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'github_repo_row_id must reference a repository of the same org'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS projects_github_repo_check ON projects;
CREATE TRIGGER projects_github_repo_check
  BEFORE INSERT OR UPDATE OF github_repo_row_id ON projects
  FOR EACH ROW EXECUTE FUNCTION projects_check_github_repo();

-- ------------------------------------------------------------ snapshots (extend)
-- A GitHub snapshot has no upload row, so upload_id must be nullable. The UNIQUE on upload_id is kept
-- (Postgres allows many NULLs). The CHECK below keeps every snapshot tied to a source: an upload or a commit.
ALTER TABLE snapshots ALTER COLUMN upload_id DROP NOT NULL;
ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS commit_sha            text;
ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS branch                text;
ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS history_object_key    text;   -- tenants/{org}/snapshots/{uuid}.history.bundle, bucket 'workspaces'
ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS history_commit_count  integer;

ALTER TABLE snapshots DROP CONSTRAINT IF EXISTS snapshots_commit_sha_hex;
ALTER TABLE snapshots ADD  CONSTRAINT snapshots_commit_sha_hex
  CHECK (commit_sha IS NULL OR commit_sha ~ '^[0-9a-f]{40}$');
ALTER TABLE snapshots DROP CONSTRAINT IF EXISTS snapshots_branch_len;
ALTER TABLE snapshots ADD  CONSTRAINT snapshots_branch_len
  CHECK (branch IS NULL OR length(branch) BETWEEN 1 AND 255);
ALTER TABLE snapshots DROP CONSTRAINT IF EXISTS snapshots_source_present;
ALTER TABLE snapshots ADD  CONSTRAINT snapshots_source_present
  CHECK (upload_id IS NOT NULL OR commit_sha IS NOT NULL);
-- History key and count come together; a bundle is only ever produced for a commit snapshot.
ALTER TABLE snapshots DROP CONSTRAINT IF EXISTS snapshots_history_pair;
ALTER TABLE snapshots ADD  CONSTRAINT snapshots_history_pair
  CHECK ((history_object_key IS NULL) = (history_commit_count IS NULL)
         AND (history_object_key IS NULL OR (commit_sha IS NOT NULL AND length(history_object_key) > 0
                                             AND history_commit_count >= 0)));

-- One live snapshot per (project, commit): makes the GitHub ingest-result idempotent (the API looks the row up
-- and returns it on a retry or a duplicate webhook). After the source object is deleted (retention) the same
-- commit can be ingested again.
CREATE UNIQUE INDEX IF NOT EXISTS snapshots_project_commit_live_uq
  ON snapshots (project_id, commit_sha)
  WHERE commit_sha IS NOT NULL AND object_deleted_at IS NULL;

-- ------------------------------------------------- RLS: github_installations
ALTER TABLE github_installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_installations FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON github_installations FROM audit_app;
-- Unlink = DELETE (repos cascade, projects.github_repo_row_id becomes NULL). UPDATE for suspend/permission refresh.
GRANT SELECT, INSERT, UPDATE, DELETE ON github_installations TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON github_installations;
CREATE POLICY tenant_isolation ON github_installations TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON github_installations;   -- also lets the SECURITY DEFINER lookup read it
CREATE POLICY migrator_all ON github_installations TO audit_migrator USING (true) WITH CHECK (true);

-- ---------------------------------------------------------- RLS: github_repos
ALTER TABLE github_repos ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_repos FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON github_repos FROM audit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON github_repos TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON github_repos;
CREATE POLICY tenant_isolation ON github_repos TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON github_repos;
CREATE POLICY migrator_all ON github_repos TO audit_migrator USING (true) WITH CHECK (true);

-- ----------------------------------------------- github_webhook_deliveries
-- Replay protection for POST /v1/webhooks/github. The webhook is unauthenticated until its HMAC is verified and
-- before any org is known, so this table has NO org_id and audit_app has NO privileges on it and no policy:
-- the only way in is github_webhook_seen(). It holds opaque GitHub delivery GUIDs only (no payloads).
CREATE TABLE IF NOT EXISTS github_webhook_deliveries (
  delivery_id text PRIMARY KEY CHECK (length(delivery_id) BETWEEN 1 AND 128),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS github_webhook_deliveries_received_idx ON github_webhook_deliveries (received_at);
ALTER TABLE github_webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_webhook_deliveries FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON github_webhook_deliveries FROM PUBLIC;
REVOKE ALL ON github_webhook_deliveries FROM audit_app;   -- 0001 default privileges would otherwise grant full DML
DROP POLICY IF EXISTS migrator_all ON github_webhook_deliveries;   -- the definer functions run as the owner (audit_migrator)
CREATE POLICY migrator_all ON github_webhook_deliveries TO audit_migrator USING (true) WITH CHECK (true);

-- Returns true when this delivery id is NEW (process it), false when already seen (ignore the redelivery).
-- The caller MUST verify x-hub-signature-256 first, otherwise unauthenticated requests could fill the table.
CREATE OR REPLACE FUNCTION github_webhook_seen(p_delivery_id text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_delivery_id IS NULL OR length(p_delivery_id) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'invalid delivery id' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.github_webhook_deliveries (delivery_id)
  VALUES (p_delivery_id)
  ON CONFLICT (delivery_id) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END;
$$;
REVOKE ALL ON FUNCTION github_webhook_seen(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION github_webhook_seen(text) TO audit_app;

-- Cross-tenant, READ-ONLY lookup: which org(s) linked this installation. Returns ids only. An installation can
-- legitimately be linked by more than one org, so it returns every match (the caller handles each, in its own
-- withTenant). Suspended installations are returned too; the caller decides (it must not auto-sync them).
CREATE OR REPLACE FUNCTION github_webhook_find_org(p_installation_id bigint)
RETURNS TABLE (org_id uuid, installation_row_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT i.org_id, i.id
    FROM public.github_installations i
   WHERE i.installation_id = p_installation_id;
END;
$$;
REVOKE ALL ON FUNCTION github_webhook_find_org(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION github_webhook_find_org(bigint) TO audit_app;

-- Housekeeping so the table does not grow forever: forgets delivery ids older than p_days (min 7; GitHub's
-- redelivery window is not verified here). Returns rows removed. Optional: call from any daily job;
-- nothing in this migration depends on it.
CREATE OR REPLACE FUNCTION github_webhook_purge(p_days integer DEFAULT 30)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_rows integer;
BEGIN
  DELETE FROM public.github_webhook_deliveries
   WHERE received_at < now() - make_interval(days => greatest(coalesce(p_days, 30), 7));
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;
REVOKE ALL ON FUNCTION github_webhook_purge(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION github_webhook_purge(integer) TO audit_app;

COMMIT;
