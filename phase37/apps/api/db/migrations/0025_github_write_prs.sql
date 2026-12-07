-- 0025_github_write_prs.sql
-- Phase 4 / builder 4c: GitHub write scope (new branch + pull request delivery of an APPROVED patch).
--   1. github_write_optin_events      append-only record of who opted an installation into write, and when
--   2. remediation_prs                one row per delivered patch (identity is immutable; a few progress columns are set once)
--   3. remediation_pr_status_history  append-only status history, transitions enforced by a trigger
-- Same hardening style as 0016: RLS ENABLE + FORCE, USING + WITH CHECK on app.current_org_id, REVOKE ALL then least-privilege
-- GRANTs to audit_app, migrator_all policy, same-org trigger checks (plain FKs are checked as the owner and bypass RLS).
-- No column in this migration can hold a token, a key or a secret value.
-- NOTE: remediation_prs.patch_id has NO foreign key on purpose: the patch table belongs to migration 0024 (builder 4b) and
-- this migration must not depend on its name. Integrity is enforced in the service (the approved-patch port loads the patch
-- under the same tenant before anything is written). TODO(integrator): add FK patch_id -> <0024 patch table>(id) if 4b agrees.
BEGIN;

-- ------------------------------------------------------------ 1. opt-in events (append-only)
-- Current state of an installation = its NEWEST event. 'requested' needs the acknowledgement version the owner accepted.
CREATE TABLE IF NOT EXISTS github_write_optin_events (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  installation_row_id uuid NOT NULL REFERENCES github_installations (id) ON DELETE CASCADE,
  event               text NOT NULL CHECK (event IN ('requested', 'activated', 'revoked')),
  actor_user_id       uuid NOT NULL,                 -- a real person; write opt-in is never done by the system
  ack_version         text CHECK (ack_version IS NULL OR length(ack_version) BETWEEN 1 AND 40),
  reason              text CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 80),  -- fixed codes only
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT github_write_optin_ack_required CHECK (event <> 'requested' OR ack_version IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS github_write_optin_events_inst_idx
  ON github_write_optin_events (org_id, installation_row_id, created_at DESC);

-- ------------------------------------------------------------ 2. remediation_prs
CREATE TABLE IF NOT EXISTS remediation_prs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id          uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  patch_id            uuid NOT NULL,                 -- see header note: no FK
  finding_ids         uuid[] NOT NULL CHECK (cardinality(finding_ids) BETWEEN 1 AND 50),
  repo_row_id         uuid NOT NULL REFERENCES github_repos (id) ON DELETE CASCADE,
  installation_row_id uuid NOT NULL REFERENCES github_installations (id) ON DELETE CASCADE,
  base_branch         text NOT NULL CHECK (length(base_branch) BETWEEN 1 AND 255),   -- the repo default branch when delivered
  base_commit_sha     text NOT NULL CHECK (base_commit_sha ~ '^[0-9a-f]{40}$'),      -- the AUDITED commit the branch starts from
  head_branch         text NOT NULL CHECK (head_branch ~ '^audit/fix-[0-9a-f]{12}$'), -- the only shape the platform may create
  head_commit_sha     text CHECK (head_commit_sha IS NULL OR head_commit_sha ~ '^[0-9a-f]{40}$'),
  pr_number           integer CHECK (pr_number IS NULL OR pr_number > 0),
  patch_origin        text NOT NULL CHECK (patch_origin IN ('ai', 'template')),
  approved_by_user_id uuid NOT NULL,                 -- the recorded human approval (copied from the patch at delivery time)
  approved_at         timestamptz NOT NULL,
  requested_by_user_id uuid NOT NULL,
  current_status      text NOT NULL DEFAULT 'creating_branch'
                      CHECK (current_status IN ('creating_branch', 'branch_created', 'pr_open', 'merged', 'closed_unmerged', 'failed')),
  status_changed_at   timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  -- Defence in depth for the main invariant: the head branch is never the base branch and never a protected name.
  CONSTRAINT remediation_prs_head_not_base CHECK (head_branch <> base_branch),
  CONSTRAINT remediation_prs_base_branch_charset CHECK (base_branch !~ '[[:cntrl:]]'),
  -- A status that implies a pushed branch / an opened PR can only exist once those facts are recorded.
  CONSTRAINT remediation_prs_status_facts CHECK (
    (current_status NOT IN ('branch_created') OR head_commit_sha IS NOT NULL)
    AND (current_status NOT IN ('pr_open', 'merged', 'closed_unmerged') OR (head_commit_sha IS NOT NULL AND pr_number IS NOT NULL))
  ),
  UNIQUE (org_id, patch_id),                         -- one delivery per patch
  UNIQUE (org_id, repo_row_id, head_branch)
);
CREATE UNIQUE INDEX IF NOT EXISTS remediation_prs_repo_pr_uq
  ON remediation_prs (org_id, repo_row_id, pr_number) WHERE pr_number IS NOT NULL;   -- webhook lookup
CREATE INDEX IF NOT EXISTS remediation_prs_project_idx ON remediation_prs (org_id, project_id, created_at DESC);

-- Same-org check for project / repo / installation (SECURITY INVOKER: runs under RLS, so a foreign row is invisible).
CREATE OR REPLACE FUNCTION remediation_prs_check_refs() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = NEW.project_id AND p.org_id = NEW.org_id)
     OR NOT EXISTS (SELECT 1 FROM public.github_repos r WHERE r.id = NEW.repo_row_id AND r.org_id = NEW.org_id
                      AND r.installation_row_id = NEW.installation_row_id)
     OR NOT EXISTS (SELECT 1 FROM public.github_installations i WHERE i.id = NEW.installation_row_id AND i.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'project, repository and installation must belong to the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS remediation_prs_refs_check ON remediation_prs;
CREATE TRIGGER remediation_prs_refs_check
  BEFORE INSERT ON remediation_prs
  FOR EACH ROW EXECUTE FUNCTION remediation_prs_check_refs();

-- Immutability: only head_commit_sha / pr_number (each settable once, from NULL), current_status and status_changed_at may change.
-- Column-level GRANT below enforces the same for audit_app; this trigger also covers every other role.
CREATE OR REPLACE FUNCTION remediation_prs_guard_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.patch_id IS DISTINCT FROM OLD.patch_id OR NEW.finding_ids IS DISTINCT FROM OLD.finding_ids
     OR NEW.repo_row_id IS DISTINCT FROM OLD.repo_row_id OR NEW.installation_row_id IS DISTINCT FROM OLD.installation_row_id
     OR NEW.base_branch IS DISTINCT FROM OLD.base_branch OR NEW.base_commit_sha IS DISTINCT FROM OLD.base_commit_sha
     OR NEW.head_branch IS DISTINCT FROM OLD.head_branch OR NEW.patch_origin IS DISTINCT FROM OLD.patch_origin
     OR NEW.approved_by_user_id IS DISTINCT FROM OLD.approved_by_user_id OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'remediation_prs identity columns are immutable' USING ERRCODE = '42501';
  END IF;
  IF OLD.head_commit_sha IS NOT NULL AND NEW.head_commit_sha IS DISTINCT FROM OLD.head_commit_sha THEN
    RAISE EXCEPTION 'head_commit_sha is set once' USING ERRCODE = '42501';
  END IF;
  IF OLD.pr_number IS NOT NULL AND NEW.pr_number IS DISTINCT FROM OLD.pr_number THEN
    RAISE EXCEPTION 'pr_number is set once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS remediation_prs_update_guard ON remediation_prs;
CREATE TRIGGER remediation_prs_update_guard
  BEFORE UPDATE ON remediation_prs
  FOR EACH ROW EXECUTE FUNCTION remediation_prs_guard_update();

-- ------------------------------------------------------------ 3. status history (append-only)
CREATE TABLE IF NOT EXISTS remediation_pr_status_history (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  pr_id            uuid NOT NULL REFERENCES remediation_prs (id) ON DELETE CASCADE,
  status           text NOT NULL CHECK (status IN ('creating_branch', 'branch_created', 'pr_open', 'merged', 'closed_unmerged', 'failed')),
  reason           text CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 80),     -- fixed codes only, never GitHub text
  actor_user_id    uuid,                                                                -- NULL = system / webhook
  github_delivery  text CHECK (github_delivery IS NULL OR length(github_delivery) BETWEEN 1 AND 128),  -- webhook delivery guid
  merge_commit_sha text CHECK (merge_commit_sha IS NULL OR merge_commit_sha ~ '^[0-9a-f]{40}$'),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS remediation_pr_status_history_pr_idx ON remediation_pr_status_history (org_id, pr_id, created_at);

-- BEFORE INSERT: same-org parent, and the transition must be legal. SELECT ... FOR UPDATE serialises concurrent writers
-- (two webhook deliveries, or a webhook racing a retry) on the parent row.
-- Legal transitions:
--   (none) -> creating_branch
--   creating_branch -> branch_created | failed | creating_branch (stale-claim retake, decided in the service)
--   branch_created  -> pr_open | failed | creating_branch (resume)
--   failed          -> creating_branch (retry)
--   pr_open         -> merged | closed_unmerged
--   closed_unmerged -> pr_open (GitHub reopen)
--   merged          -> nothing (terminal)
CREATE OR REPLACE FUNCTION remediation_pr_history_check() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_prev text;
BEGIN
  SELECT p.current_status INTO v_prev
    FROM public.remediation_prs p
   WHERE p.id = NEW.pr_id AND p.org_id = NEW.org_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'pr_id must reference a record of the same org' USING ERRCODE = '23503';
  END IF;
  -- The parent row is created with current_status = creating_branch together with its first history row, so the
  -- first row's "previous" is creating_branch itself and is allowed once (see the NOT EXISTS test).
  IF NOT EXISTS (SELECT 1 FROM public.remediation_pr_status_history h WHERE h.pr_id = NEW.pr_id AND h.org_id = NEW.org_id) THEN
    IF NEW.status <> 'creating_branch' THEN
      RAISE EXCEPTION 'first status must be creating_branch' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT (
       (v_prev = 'creating_branch' AND NEW.status IN ('branch_created', 'failed', 'creating_branch'))
    OR (v_prev = 'branch_created'  AND NEW.status IN ('pr_open', 'failed', 'creating_branch'))
    OR (v_prev = 'failed'          AND NEW.status = 'creating_branch')
    OR (v_prev = 'pr_open'         AND NEW.status IN ('merged', 'closed_unmerged'))
    OR (v_prev = 'closed_unmerged' AND NEW.status = 'pr_open')
  ) THEN
    RAISE EXCEPTION 'illegal status transition % -> %', v_prev, NEW.status USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS remediation_pr_history_check_trg ON remediation_pr_status_history;
CREATE TRIGGER remediation_pr_history_check_trg
  BEFORE INSERT ON remediation_pr_status_history
  FOR EACH ROW EXECUTE FUNCTION remediation_pr_history_check();

-- AFTER INSERT: keeps remediation_prs.current_status equal to the newest history row (single source of truth = history).
-- Runs as the invoking role; audit_app holds the column-level UPDATE below. The CHECK remediation_prs_status_facts
-- rejects the whole insert if head_commit_sha / pr_number were not recorded first.
CREATE OR REPLACE FUNCTION remediation_pr_history_sync() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.remediation_prs
     SET current_status = NEW.status, status_changed_at = NEW.created_at
   WHERE id = NEW.pr_id AND org_id = NEW.org_id;
  RETURN NULL;
END
$$;
DROP TRIGGER IF EXISTS remediation_pr_history_sync_trg ON remediation_pr_status_history;
CREATE TRIGGER remediation_pr_history_sync_trg
  AFTER INSERT ON remediation_pr_status_history
  FOR EACH ROW EXECUTE FUNCTION remediation_pr_history_sync();

-- Both append-only tables reject UPDATE for every role (DELETE is only possible through the parent's ON DELETE CASCADE:
-- audit_app has no DELETE grant, same pattern as audit_log).
CREATE OR REPLACE FUNCTION github_write_reject_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '42501';
END
$$;
DROP TRIGGER IF EXISTS github_write_optin_no_update ON github_write_optin_events;
CREATE TRIGGER github_write_optin_no_update
  BEFORE UPDATE ON github_write_optin_events FOR EACH ROW EXECUTE FUNCTION github_write_reject_update();
DROP TRIGGER IF EXISTS remediation_pr_history_no_update ON remediation_pr_status_history;
CREATE TRIGGER remediation_pr_history_no_update
  BEFORE UPDATE ON remediation_pr_status_history FOR EACH ROW EXECUTE FUNCTION github_write_reject_update();

-- Opt-in event: installation must be of the same org (invoker trigger, same idea as github_repos).
CREATE OR REPLACE FUNCTION github_write_optin_check() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.github_installations i WHERE i.id = NEW.installation_row_id AND i.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'installation_row_id must reference an installation of the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS github_write_optin_check_trg ON github_write_optin_events;
CREATE TRIGGER github_write_optin_check_trg
  BEFORE INSERT ON github_write_optin_events FOR EACH ROW EXECUTE FUNCTION github_write_optin_check();

-- ------------------------------------------------------------ RLS + grants
ALTER TABLE github_write_optin_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_write_optin_events FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON github_write_optin_events FROM PUBLIC;
REVOKE ALL ON github_write_optin_events FROM audit_app;
GRANT SELECT, INSERT ON github_write_optin_events TO audit_app;             -- append-only: no UPDATE, no DELETE
DROP POLICY IF EXISTS tenant_isolation ON github_write_optin_events;
CREATE POLICY tenant_isolation ON github_write_optin_events TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON github_write_optin_events;
CREATE POLICY migrator_all ON github_write_optin_events TO audit_migrator USING (true) WITH CHECK (true);

ALTER TABLE remediation_prs ENABLE ROW LEVEL SECURITY;
ALTER TABLE remediation_prs FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON remediation_prs FROM PUBLIC;
REVOKE ALL ON remediation_prs FROM audit_app;
GRANT SELECT, INSERT ON remediation_prs TO audit_app;
GRANT UPDATE (head_commit_sha, pr_number, current_status, status_changed_at) ON remediation_prs TO audit_app;  -- no DELETE
DROP POLICY IF EXISTS tenant_isolation ON remediation_prs;
CREATE POLICY tenant_isolation ON remediation_prs TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON remediation_prs;
CREATE POLICY migrator_all ON remediation_prs TO audit_migrator USING (true) WITH CHECK (true);

ALTER TABLE remediation_pr_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE remediation_pr_status_history FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON remediation_pr_status_history FROM PUBLIC;
REVOKE ALL ON remediation_pr_status_history FROM audit_app;
GRANT SELECT, INSERT ON remediation_pr_status_history TO audit_app;         -- append-only
DROP POLICY IF EXISTS tenant_isolation ON remediation_pr_status_history;
CREATE POLICY tenant_isolation ON remediation_pr_status_history TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON remediation_pr_status_history;
CREATE POLICY migrator_all ON remediation_pr_status_history TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
