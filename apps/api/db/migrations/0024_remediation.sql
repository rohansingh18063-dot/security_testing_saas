-- 0024_remediation.sql
-- Phase 4 (4b-patches): patches, approvals, verification evidence, history.
--   remediation_patches                : one immutable diff per row; only state and lifecycle columns may change.
--   remediation_approvals              : append-only. A named human (owner/admin) plus a reason.
--   remediation_verifications          : append-only result of a verification run.
--   remediation_verification_evidence  : append-only evidence rows; 'verified' is impossible without them.
--   remediation_events                 : append-only history, written by a trigger on every state change.
-- Guarantees that live IN THE DATABASE (the API checks them too, but the API is not the last line of defence):
--   * a patch cannot reach 'approved' or 'applied' without a matching approval row (same diff hash);
--   * the approval's approved_by must be the session user (app.current_user_id), not the worker system user, and
--     must be an owner/admin of the org in org_members;
--   * a patch cannot reach 'verified' without a 'verified' verification that has all four evidence kinds;
--   * states move only along the state machine (mirrors PATCH_TRANSITIONS in packages/shared/src/remediation.ts);
--   * diff, hash, files, finding, snapshot and origin never change after insert;
--   * the stored diff hash must equal sha256(diff) and a diff with a private key block is refused.
-- RLS: ENABLE + FORCE, USING + WITH CHECK on app.current_org_id (same shape as 0019). Least-privilege grants.
-- Requires 0002 (organizations, org_members), 0006 (projects, snapshots), 0010 (findings).
-- Note: llm_call_id has NO foreign key on purpose: llm_calls (0021, owner 3a) may be deployed later or pruned.
BEGIN;

-- ------------------------------------------------------------------ remediation_patches
CREATE TABLE IF NOT EXISTS remediation_patches (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id        uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  finding_id        uuid NOT NULL REFERENCES findings (id) ON DELETE CASCADE,
  -- The audited snapshot the diff was built against and must apply to.
  snapshot_id       uuid NOT NULL REFERENCES snapshots (id) ON DELETE CASCADE,
  origin            text NOT NULL CHECK (origin IN ('template', 'ai')),
  template_id       text CHECK (template_id IS NULL OR template_id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  -- Present exactly for AI patches: prompt version and the llm_calls id (docs/08 section 3, evidence-linked).
  prompt_version    text CHECK (prompt_version IS NULL OR char_length(prompt_version) BETWEEN 1 AND 64),
  llm_call_id       uuid,
  state             text NOT NULL DEFAULT 'proposed'
                    CHECK (state IN ('proposed', 'approved', 'applied', 'verified', 'failed', 'rolled_back')),
  delivery          text NOT NULL DEFAULT 'zip_bundle' CHECK (delivery IN ('zip_bundle', 'pull_request')),
  diff              text NOT NULL CHECK (char_length(diff) <= 200000),
  diff_sha256       text NOT NULL CHECK (diff_sha256 ~ '^[0-9a-f]{64}$'),
  files_touched     text[] NOT NULL CHECK (cardinality(files_touched) BETWEEN 0 AND 20),
  additions         integer NOT NULL CHECK (additions >= 0),
  deletions         integer NOT NULL CHECK (deletions >= 0),
  rationale         text NOT NULL CHECK (char_length(rationale) <= 4000),
  -- [{ecosystem,name,version,change:'added'}]; a non-empty list demands dependencyAck on approval.
  new_dependencies  jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(new_dependencies) = 'array'),
  validation_status text NOT NULL DEFAULT 'pending' CHECK (validation_status IN ('pending', 'passed', 'failed')),
  validation        jsonb,
  -- Set when validation flags a CI/secrets path or a lockfile; approval must then carry extra_path_ack.
  requires_extra_path_ack boolean NOT NULL DEFAULT false,
  failed_reason     text CHECK (failed_reason IS NULL OR char_length(failed_reason) <= 500),
  -- users.id of the proposer. No FK (same reason as suppressions.created_by).
  created_by        uuid NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  applied_at        timestamptz,
  verified_at       timestamptz,
  rolled_back_at    timestamptz,

  CONSTRAINT remediation_patches_hash_matches CHECK (diff_sha256 = encode(sha256(convert_to(diff, 'UTF8')), 'hex')),
  -- Last layer against a secret value embedded in a patch: any PEM private key block is refused outright.
  CONSTRAINT remediation_patches_no_private_key CHECK (diff !~ '-----BEGIN [A-Z ]*PRIVATE KEY-----'),
  -- AI patches carry a prompt version; templates carry a template id; never both, never neither.
  CONSTRAINT remediation_patches_origin_shape CHECK (
    (origin = 'template' AND template_id IS NOT NULL AND prompt_version IS NULL AND llm_call_id IS NULL)
    OR
    (origin = 'ai' AND template_id IS NULL AND prompt_version IS NOT NULL)
  ),
  -- Nothing past 'proposed' unless validation passed. (A validation-failed patch is stored as 'failed'.)
  CONSTRAINT remediation_patches_validated CHECK (
    state IN ('proposed', 'failed', 'rolled_back') OR validation_status = 'passed'
  ),
  CONSTRAINT remediation_patches_proposed_validated CHECK (state <> 'proposed' OR validation_status = 'passed'),
  -- Lifecycle timestamps must agree with the state.
  CONSTRAINT remediation_patches_ts CHECK (
    (state NOT IN ('applied', 'verified') OR applied_at IS NOT NULL)
    AND (state <> 'verified' OR verified_at IS NOT NULL)
    AND (state <> 'rolled_back' OR rolled_back_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS remediation_patches_org_project_idx ON remediation_patches (org_id, project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS remediation_patches_finding_idx ON remediation_patches (finding_id, created_at DESC);
-- At most one live (not terminal) patch per finding and delivery so two people do not review competing diffs.
CREATE UNIQUE INDEX IF NOT EXISTS remediation_patches_one_live_per_finding
  ON remediation_patches (finding_id)
  WHERE state IN ('proposed', 'approved', 'applied');

-- ------------------------------------------------------------------ remediation_approvals
CREATE TABLE IF NOT EXISTS remediation_approvals (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  patch_id       uuid NOT NULL REFERENCES remediation_patches (id) ON DELETE CASCADE,
  decision       text NOT NULL CHECK (decision IN ('approved', 'rejected')),
  approved_by    uuid NOT NULL,
  approver_role  text NOT NULL CHECK (approver_role IN ('owner', 'admin')),
  reason         text NOT NULL CHECK (char_length(btrim(reason)) >= 10 AND char_length(reason) <= 2000),
  dependency_ack boolean NOT NULL DEFAULT false,
  extra_path_ack boolean NOT NULL DEFAULT false,
  -- The hash of the diff the human reviewed; the trigger compares it with the patch.
  diff_sha256    text NOT NULL CHECK (diff_sha256 ~ '^[0-9a-f]{64}$'),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS remediation_approvals_patch_idx ON remediation_approvals (patch_id);
CREATE UNIQUE INDEX IF NOT EXISTS remediation_approvals_one_approved
  ON remediation_approvals (patch_id) WHERE decision = 'approved';

-- ------------------------------------------------------------------ verifications + evidence
CREATE TABLE IF NOT EXISTS remediation_verifications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  patch_id           uuid NOT NULL REFERENCES remediation_patches (id) ON DELETE CASCADE,
  outcome            text NOT NULL CHECK (outcome IN
                       ('verified', 'fix_applied', 'finding_remains', 'regressed', 'new_findings', 'error')),
  rescan_run_id      uuid,   -- id of the re-scan run (no audit row: the re-scan must never touch real findings)
  finding_present    boolean,
  new_findings_count integer CHECK (new_findings_count IS NULL OR new_findings_count >= 0),
  tests_status       text NOT NULL CHECK (tests_status IN ('passed', 'failed', 'not_run', 'unavailable')),
  tests_total        integer CHECK (tests_total IS NULL OR tests_total >= 0),
  tests_failed       integer CHECK (tests_failed IS NULL OR tests_failed >= 0),
  mode_b_used        boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  -- 'verified' means: re-scan done, finding gone, nothing new, tests really ran and passed.
  CONSTRAINT remediation_verified_shape CHECK (
    outcome <> 'verified' OR (
      rescan_run_id IS NOT NULL AND finding_present = false AND new_findings_count = 0
      AND tests_status = 'passed' AND coalesce(tests_total, 0) > 0 AND coalesce(tests_failed, 1) = 0
      AND mode_b_used = true)
  ),
  -- 'fix_applied' means tests did not give a clean pass; with passing tests the outcome would be 'verified'.
  CONSTRAINT remediation_fix_applied_shape CHECK (outcome <> 'fix_applied' OR tests_status <> 'passed')
);
CREATE INDEX IF NOT EXISTS remediation_verifications_patch_idx ON remediation_verifications (patch_id, created_at DESC);

CREATE TABLE IF NOT EXISTS remediation_verification_evidence (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  verification_id uuid NOT NULL REFERENCES remediation_verifications (id) ON DELETE CASCADE,
  patch_id        uuid NOT NULL REFERENCES remediation_patches (id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('rescan', 'finding_absent', 'no_new_findings', 'tests')),
  ref             uuid,
  detail          jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(detail) = 'object'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- A re-scan row without the audit id it points at is not evidence.
  CONSTRAINT remediation_evidence_rescan_ref CHECK (kind <> 'rescan' OR ref IS NOT NULL),
  UNIQUE (verification_id, kind)
);

-- ------------------------------------------------------------------ remediation_events
CREATE TABLE IF NOT EXISTS remediation_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  patch_id      uuid NOT NULL REFERENCES remediation_patches (id) ON DELETE CASCADE,
  event_type    text NOT NULL CHECK (event_type ~ '^[a-z_]{1,40}$'),
  from_state    text,
  to_state      text,
  actor_user_id uuid NOT NULL,
  -- Plain facts only (reasons, counts, ids). The API never puts diff text or file content here.
  detail        jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(detail) = 'object' AND pg_column_size(detail) < 8192),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS remediation_events_patch_idx ON remediation_events (patch_id, created_at);

-- ------------------------------------------------------------------ helper: current session values
CREATE OR REPLACE FUNCTION remediation_current_user() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.current_user_id', true), '')::uuid $$;
-- Default privileges revoke EXECUTE from PUBLIC, and the trigger functions below call this as audit_app.
GRANT EXECUTE ON FUNCTION remediation_current_user() TO audit_app;

-- ------------------------------------------------------------------ triggers: patches
-- INSERT: parents must be visible and of the same org; a new patch is 'proposed' (validated) or 'failed' (not).
CREATE OR REPLACE FUNCTION remediation_patches_check_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM findings f WHERE f.id = NEW.finding_id AND f.org_id = NEW.org_id AND f.project_id = NEW.project_id) THEN
    RAISE EXCEPTION 'finding_id must reference a finding of the same org and project' USING ERRCODE = '23503';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM snapshots s WHERE s.id = NEW.snapshot_id AND s.org_id = NEW.org_id AND s.project_id = NEW.project_id) THEN
    RAISE EXCEPTION 'snapshot_id must reference a snapshot of the same org and project' USING ERRCODE = '23503';
  END IF;
  IF NEW.state NOT IN ('proposed', 'failed') THEN
    RAISE EXCEPTION 'a patch is created as proposed (or failed when validation failed)' USING ERRCODE = '23514';
  END IF;
  IF NEW.state = 'failed' AND NEW.validation_status <> 'failed' THEN
    RAISE EXCEPTION 'only a validation failure may create a failed patch' USING ERRCODE = '23514';
  END IF;
  IF NEW.applied_at IS NOT NULL OR NEW.verified_at IS NOT NULL OR NEW.rolled_back_at IS NOT NULL THEN
    RAISE EXCEPTION 'lifecycle timestamps are set by the database' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS remediation_patches_insert_check ON remediation_patches;
CREATE TRIGGER remediation_patches_insert_check BEFORE INSERT ON remediation_patches
  FOR EACH ROW EXECUTE FUNCTION remediation_patches_check_insert();

-- UPDATE: immutability, state machine, approval/verification preconditions, timestamps.
CREATE OR REPLACE FUNCTION remediation_patches_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  appr remediation_approvals%ROWTYPE;
  ver  remediation_verifications%ROWTYPE;
BEGIN
  IF NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.project_id <> OLD.project_id
     OR NEW.finding_id <> OLD.finding_id OR NEW.snapshot_id <> OLD.snapshot_id OR NEW.origin <> OLD.origin
     OR NEW.template_id IS DISTINCT FROM OLD.template_id OR NEW.diff <> OLD.diff OR NEW.diff_sha256 <> OLD.diff_sha256
     OR NEW.files_touched <> OLD.files_touched OR NEW.new_dependencies <> OLD.new_dependencies
     OR NEW.validation_status <> OLD.validation_status OR NEW.delivery <> OLD.delivery
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at
     OR NEW.requires_extra_path_ack <> OLD.requires_extra_path_ack THEN
    RAISE EXCEPTION 'remediation patches are immutable apart from their lifecycle state' USING ERRCODE = '23514';
  END IF;

  IF NEW.state = OLD.state THEN
    -- No state change: lifecycle columns must not move either.
    IF NEW.applied_at IS DISTINCT FROM OLD.applied_at OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.rolled_back_at IS DISTINCT FROM OLD.rolled_back_at THEN
      RAISE EXCEPTION 'lifecycle timestamps change only with the state' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  -- State machine (mirror of PATCH_TRANSITIONS).
  IF NOT (
       (OLD.state = 'proposed' AND NEW.state IN ('approved', 'failed'))
    OR (OLD.state = 'approved' AND NEW.state IN ('applied', 'failed', 'rolled_back'))
    OR (OLD.state = 'applied'  AND NEW.state IN ('verified', 'failed', 'rolled_back'))
    OR (OLD.state = 'verified' AND NEW.state = 'rolled_back')
    OR (OLD.state = 'failed'   AND NEW.state = 'rolled_back' AND OLD.applied_at IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'illegal patch state transition % -> %', OLD.state, NEW.state USING ERRCODE = '23514';
  END IF;

  IF NEW.state = 'failed' AND NEW.failed_reason IS NULL THEN
    RAISE EXCEPTION 'a failed patch needs a failed_reason' USING ERRCODE = '23514';
  END IF;

  IF NEW.state IN ('approved', 'applied') THEN
    -- THE core rule: no approval row (named human, owner/admin, reason, same diff) => no approved/applied.
    SELECT * INTO appr FROM remediation_approvals a
      WHERE a.patch_id = NEW.id AND a.decision = 'approved';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'patch has no recorded human approval' USING ERRCODE = '23514';
    END IF;
    IF appr.diff_sha256 <> NEW.diff_sha256 THEN
      RAISE EXCEPTION 'approval was given for a different diff' USING ERRCODE = '23514';
    END IF;
    IF jsonb_array_length(NEW.new_dependencies) > 0 AND NOT appr.dependency_ack THEN
      RAISE EXCEPTION 'new dependencies need an explicit approval item' USING ERRCODE = '23514';
    END IF;
    IF NEW.requires_extra_path_ack AND NOT appr.extra_path_ack THEN
      RAISE EXCEPTION 'this patch touches a sensitive path and needs the extra confirmation' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.state = 'applied' THEN
    NEW.applied_at := now();
  ELSIF NEW.state = 'verified' THEN
    -- Evidence rule: a 'verified' verification with every evidence kind, all bound to this patch.
    SELECT * INTO ver FROM remediation_verifications v
      WHERE v.patch_id = NEW.id AND v.outcome = 'verified' ORDER BY v.created_at DESC LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'no verified verification result for this patch' USING ERRCODE = '23514';
    END IF;
    IF (SELECT count(DISTINCT e.kind) FROM remediation_verification_evidence e
          WHERE e.verification_id = ver.id AND e.patch_id = NEW.id) < 4 THEN
      RAISE EXCEPTION 'verification evidence is incomplete' USING ERRCODE = '23514';
    END IF;
    NEW.verified_at := now();
  ELSIF NEW.state = 'rolled_back' THEN
    NEW.rolled_back_at := now();
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS remediation_patches_guard_trg ON remediation_patches;
CREATE TRIGGER remediation_patches_guard_trg BEFORE UPDATE ON remediation_patches
  FOR EACH ROW EXECUTE FUNCTION remediation_patches_guard();

-- History: every state change writes an event, so history cannot be skipped by a code path.
CREATE OR REPLACE FUNCTION remediation_patches_log() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO remediation_events (org_id, patch_id, event_type, from_state, to_state, actor_user_id, detail)
    VALUES (NEW.org_id, NEW.id, 'created', NULL, NEW.state, NEW.created_by,
            jsonb_build_object('origin', NEW.origin, 'validation', NEW.validation_status));
  ELSIF NEW.state <> OLD.state THEN
    INSERT INTO remediation_events (org_id, patch_id, event_type, from_state, to_state, actor_user_id, detail)
    VALUES (NEW.org_id, NEW.id, 'state_changed', OLD.state, NEW.state,
            coalesce(remediation_current_user(), '00000000-0000-0000-0000-000000000000'::uuid),
            CASE WHEN NEW.failed_reason IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('reason', NEW.failed_reason) END);
  END IF;
  RETURN NULL;
END
$$;
DROP TRIGGER IF EXISTS remediation_patches_log_trg ON remediation_patches;
CREATE TRIGGER remediation_patches_log_trg AFTER INSERT OR UPDATE ON remediation_patches
  FOR EACH ROW EXECUTE FUNCTION remediation_patches_log();

-- ------------------------------------------------------------------ triggers: approvals
CREATE OR REPLACE FUNCTION remediation_approvals_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  p remediation_patches%ROWTYPE;
  member_role text;
BEGIN
  SELECT * INTO p FROM remediation_patches WHERE id = NEW.patch_id AND org_id = NEW.org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'patch_id must reference a patch of the same org' USING ERRCODE = '23503';
  END IF;
  IF p.state <> 'proposed' THEN
    RAISE EXCEPTION 'only a proposed patch can be approved or rejected' USING ERRCODE = '23514';
  END IF;
  -- Named human: the session user, never the worker system user (all zeros) and never a different user's id.
  IF NEW.approved_by IS DISTINCT FROM remediation_current_user()
     OR NEW.approved_by = '00000000-0000-0000-0000-000000000000'::uuid THEN
    RAISE EXCEPTION 'approved_by must be the signed-in human user' USING ERRCODE = '23514';
  END IF;
  SELECT m.role INTO member_role FROM org_members m WHERE m.org_id = NEW.org_id AND m.user_id = NEW.approved_by;
  IF member_role IS NULL OR member_role NOT IN ('owner', 'admin') OR member_role <> NEW.approver_role THEN
    RAISE EXCEPTION 'approver must be an owner or admin of this organization' USING ERRCODE = '23514';
  END IF;
  IF NEW.diff_sha256 <> p.diff_sha256 THEN
    RAISE EXCEPTION 'approval must reference the exact diff that was reviewed' USING ERRCODE = '23514';
  END IF;
  IF NEW.decision = 'approved' THEN
    IF p.validation_status <> 'passed' THEN
      RAISE EXCEPTION 'a patch that failed validation cannot be approved' USING ERRCODE = '23514';
    END IF;
    IF jsonb_array_length(p.new_dependencies) > 0 AND NOT NEW.dependency_ack THEN
      RAISE EXCEPTION 'new dependencies need an explicit approval item' USING ERRCODE = '23514';
    END IF;
    IF p.requires_extra_path_ack AND NOT NEW.extra_path_ack THEN
      RAISE EXCEPTION 'sensitive path needs the extra confirmation' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS remediation_approvals_check_trg ON remediation_approvals;
CREATE TRIGGER remediation_approvals_check_trg BEFORE INSERT ON remediation_approvals
  FOR EACH ROW EXECUTE FUNCTION remediation_approvals_check();

-- ------------------------------------------------------------------ triggers: verification parents
CREATE OR REPLACE FUNCTION remediation_verifications_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM remediation_patches p WHERE p.id = NEW.patch_id AND p.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'patch_id must reference a patch of the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS remediation_verifications_check_trg ON remediation_verifications;
CREATE TRIGGER remediation_verifications_check_trg BEFORE INSERT ON remediation_verifications
  FOR EACH ROW EXECUTE FUNCTION remediation_verifications_check();

CREATE OR REPLACE FUNCTION remediation_evidence_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM remediation_verifications v
                 WHERE v.id = NEW.verification_id AND v.org_id = NEW.org_id AND v.patch_id = NEW.patch_id) THEN
    RAISE EXCEPTION 'evidence must belong to a verification of the same org and patch' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS remediation_evidence_check_trg ON remediation_verification_evidence;
CREATE TRIGGER remediation_evidence_check_trg BEFORE INSERT ON remediation_verification_evidence
  FOR EACH ROW EXECUTE FUNCTION remediation_evidence_check();

CREATE OR REPLACE FUNCTION remediation_events_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM remediation_patches p WHERE p.id = NEW.patch_id AND p.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'patch_id must reference a patch of the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS remediation_events_check_trg ON remediation_events;
CREATE TRIGGER remediation_events_check_trg BEFORE INSERT ON remediation_events
  FOR EACH ROW EXECUTE FUNCTION remediation_events_check();

-- ------------------------------------------------------------------ RLS + grants
-- patches: SELECT, INSERT, UPDATE of lifecycle columns only. No DELETE (history is kept; cascades from org/project).
ALTER TABLE remediation_patches ENABLE ROW LEVEL SECURITY;
ALTER TABLE remediation_patches FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON remediation_patches FROM audit_app;
GRANT SELECT, INSERT ON remediation_patches TO audit_app;
GRANT UPDATE (state, failed_reason, applied_at, verified_at, rolled_back_at, updated_at) ON remediation_patches TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON remediation_patches;
CREATE POLICY tenant_isolation ON remediation_patches TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON remediation_patches;
CREATE POLICY migrator_all ON remediation_patches TO audit_migrator USING (true) WITH CHECK (true);

-- The four append-only tables: SELECT + INSERT only.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['remediation_approvals', 'remediation_verifications',
                           'remediation_verification_evidence', 'remediation_events'] LOOP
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
END
$$;

COMMIT;
