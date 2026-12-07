-- 0010_findings_engine.sql
-- Sprint 6 (workstream A): the findings engine. audit_findings rows (one per scanner hit per
-- audit, append-only) are promoted at audit finish into project-level findings with a stable
-- fingerprint and a lifecycle.
--   findings            one row per (project, fingerprint); status moves under a guard trigger
--   finding_occurrences one row per (finding, audit) where the finding was seen. Append-only.
--   finding_events      lifecycle history. Append-only.
-- Same RLS shape as 0003 / 0006 / 0007 / 0008 / 0009. Requires PostgreSQL 15+ (as 0008/0009).
-- The status transition table mirrors canTransitionFinding in @audit/shared
-- (finding-lifecycle.ts). Keep the two in sync.
BEGIN;

-- ------------------------------------------------------------------- findings
CREATE TABLE IF NOT EXISTS findings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id            uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  -- sha256 hex from fingerprintFinding(); line numbers are not part of it.
  fingerprint           text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  module_id             text NOT NULL,
  rule_id               text NOT NULL,
  title                 text NOT NULL,
  description           text,
  severity              text NOT NULL
                        CHECK (severity IN ('critical', 'high', 'medium', 'low', 'info')),
  severity_basis        jsonb NOT NULL DEFAULT '{}',
  -- Not in the contract column list, but FindingSummaryDto needs it.
  confidence            text NOT NULL
                        CHECK (confidence IN ('confirmed', 'likely', 'potential', 'fp_candidate')),
  status                text NOT NULL DEFAULT 'open'
                        CHECK (status IN ('open', 'acknowledged', 'accepted_risk', 'false_positive',
                                          'verified_resolved', 'reopened')),
  -- Nullable so ON DELETE SET NULL keeps the finding if an audit row is ever removed.
  first_seen_audit_id   uuid REFERENCES audits (id) ON DELETE SET NULL,
  last_seen_audit_id    uuid REFERENCES audits (id) ON DELETE SET NULL,
  first_detected_at     timestamptz NOT NULL DEFAULT now(),
  last_detected_at      timestamptz NOT NULL DEFAULT now(),
  reopen_count          integer NOT NULL DEFAULT 0 CHECK (reopen_count >= 0),
  standards             jsonb NOT NULL DEFAULT '{}',
  cwe                   text[] NOT NULL DEFAULT '{}',
  package_ecosystem     text,
  package_name          text,
  installed_version     text,
  fixed_version         text,
  file_path             text,
  line                  integer,
  accepted_until        timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, fingerprint)
);
CREATE INDEX IF NOT EXISTS findings_org_project_status_idx
  ON findings (org_id, project_id, status);
CREATE INDEX IF NOT EXISTS findings_org_severity_status_idx
  ON findings (org_id, severity, status);
CREATE INDEX IF NOT EXISTS findings_org_module_idx
  ON findings (org_id, module_id);
CREATE INDEX IF NOT EXISTS findings_project_last_seen_idx
  ON findings (project_id, last_seen_audit_id);

DROP TRIGGER IF EXISTS findings_set_updated_at ON findings;
CREATE TRIGGER findings_set_updated_at BEFORE UPDATE ON findings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------- finding_occurrences
CREATE TABLE IF NOT EXISTS finding_occurrences (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  finding_id       uuid NOT NULL REFERENCES findings (id) ON DELETE CASCADE,
  audit_id         uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  audit_finding_id uuid NOT NULL REFERENCES audit_findings (id) ON DELETE CASCADE,
  file_path        text,
  line             integer,
  detected_at      timestamptz NOT NULL DEFAULT now(),
  -- One occurrence per finding per audit (idempotent retries: ON CONFLICT DO NOTHING).
  -- If two audit_findings of one audit map to the same fingerprint, the first one wins.
  UNIQUE (finding_id, audit_id)
);
CREATE INDEX IF NOT EXISTS finding_occurrences_org_audit_idx
  ON finding_occurrences (org_id, audit_id);
CREATE INDEX IF NOT EXISTS finding_occurrences_audit_idx
  ON finding_occurrences (audit_id, finding_id);

-- -------------------------------------------------------------- finding_events
CREATE TABLE IF NOT EXISTS finding_events (
  id            bigserial PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  finding_id    uuid NOT NULL REFERENCES findings (id) ON DELETE CASCADE,
  type          text NOT NULL CHECK (length(btrim(type)) > 0),
  actor_user_id uuid,
  justification text CHECK (justification IS NULL OR length(btrim(justification)) > 0),
  payload       jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS finding_events_org_finding_idx
  ON finding_events (org_id, finding_id, id);

-- ------------------------------------------ guard: parent visibility (INSERT)
-- Plain FKs are checked as the table owner (RLS bypassed), so org B could reference org A's
-- project / audit / finding with its own org_id. These triggers run as the caller (SECURITY
-- INVOKER): RLS hides other tenants' rows, so each parent must be visible and of the same org.
CREATE OR REPLACE FUNCTION findings_check_parents() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = NEW.project_id AND p.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'project_id must reference a project of the same org'
      USING ERRCODE = '23503';
  END IF;
  -- Seen-in audits must belong to the same org and project.
  IF NEW.first_seen_audit_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM audits a
     WHERE a.id = NEW.first_seen_audit_id AND a.org_id = NEW.org_id AND a.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'first_seen_audit_id must reference an audit of the same org and project'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.last_seen_audit_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM audits a
     WHERE a.id = NEW.last_seen_audit_id AND a.org_id = NEW.org_id AND a.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'last_seen_audit_id must reference an audit of the same org and project'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
-- INSERT, and UPDATE of last_seen_audit_id (the hook moves it on every promotion).
DROP TRIGGER IF EXISTS findings_check_parents_trg ON findings;
CREATE TRIGGER findings_check_parents_trg
  BEFORE INSERT OR UPDATE OF last_seen_audit_id ON findings
  FOR EACH ROW EXECUTE FUNCTION findings_check_parents();

CREATE OR REPLACE FUNCTION finding_occurrences_check_parents() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM findings f WHERE f.id = NEW.finding_id AND f.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'finding_id must reference a finding of the same org'
      USING ERRCODE = '23503';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM audits a WHERE a.id = NEW.audit_id AND a.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'audit_id must reference an audit of the same org'
      USING ERRCODE = '23503';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM audit_findings af
     WHERE af.id = NEW.audit_finding_id AND af.org_id = NEW.org_id AND af.audit_id = NEW.audit_id
  ) THEN
    RAISE EXCEPTION 'audit_finding_id must reference an audit finding of the same org and audit'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS finding_occurrences_check_parents_trg ON finding_occurrences;
CREATE TRIGGER finding_occurrences_check_parents_trg
  BEFORE INSERT ON finding_occurrences
  FOR EACH ROW EXECUTE FUNCTION finding_occurrences_check_parents();

CREATE OR REPLACE FUNCTION finding_events_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM findings f WHERE f.id = NEW.finding_id AND f.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'finding_id must reference a finding of the same org'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS finding_events_check_parent_trg ON finding_events;
CREATE TRIGGER finding_events_check_parent_trg
  BEFORE INSERT ON finding_events
  FOR EACH ROW EXECUTE FUNCTION finding_events_check_parent();

-- ------------------------------------------------ guard: transition table
-- Mirrors canTransitionFinding in @audit/shared:
--   open       -> acknowledged | accepted_risk | false_positive | verified_resolved
--   acknowledged -> accepted_risk | false_positive | verified_resolved | reopened
--   reopened   -> acknowledged | accepted_risk | false_positive | verified_resolved
--   accepted_risk | false_positive | verified_resolved -> reopened
-- Everything else is rejected, including open -> reopened and any -> open.
-- verified_resolved is reached only by the system (audit finish hook); the database cannot
-- tell a hook from a user, so "never a manual action" is enforced in the API. The database
-- enforces that the evidence exists (below).
CREATE OR REPLACE FUNCTION finding_transition_allowed(p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE p_from
    WHEN 'open'              THEN p_to IN ('acknowledged', 'accepted_risk', 'false_positive',
                                           'verified_resolved')
    WHEN 'acknowledged'      THEN p_to IN ('accepted_risk', 'false_positive', 'verified_resolved',
                                           'reopened')
    WHEN 'reopened'          THEN p_to IN ('acknowledged', 'accepted_risk', 'false_positive',
                                           'verified_resolved')
    WHEN 'accepted_risk'     THEN p_to = 'reopened'
    WHEN 'false_positive'    THEN p_to = 'reopened'
    WHEN 'verified_resolved' THEN p_to = 'reopened'
    ELSE false
  END
$$;

-- Called by the findings_guard_update trigger, which runs as the invoking role (audit_app). New functions
-- have EXECUTE revoked from PUBLIC (0001), so grant it explicitly. Pure and IMMUTABLE: no data access.
GRANT EXECUTE ON FUNCTION finding_transition_allowed(text, text) TO audit_app;

-- BEFORE INSERT: a finding always starts open with a zero reopen count. (The status CHECK
-- alone would allow inserting a finding directly as verified_resolved.)
CREATE OR REPLACE FUNCTION findings_guard_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'open' OR NEW.reopen_count <> 0 OR NEW.accepted_until IS NOT NULL THEN
    RAISE EXCEPTION 'a new finding must be open with reopen_count 0 and no accepted_until'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS findings_guard_insert_trg ON findings;
CREATE TRIGGER findings_guard_insert_trg
  BEFORE INSERT ON findings
  FOR EACH ROW EXECUTE FUNCTION findings_guard_insert();

-- BEFORE UPDATE: immutable columns, transition table, justification / evidence enforcement.
-- Runs as the caller, so the finding_events lookups are RLS-scoped. "Same transaction" is
-- approximated by created_at = now(): now() is the transaction start time and the events
-- default created_at to now(), so only events inserted earlier in THIS transaction match
-- (a stale event from a previous transaction can never satisfy the check). Callers must not
-- set created_at explicitly on these events.
-- Event types the guard looks for (the API/hook must write exactly these):
--   accepted_risk   -> type 'accept_risk' or 'accepted_risk', non-empty justification
--   false_positive  -> type 'false_positive', non-empty justification
--   verified_resolved -> type 'verified', payload with non-empty auditId and scanner
--                        (scannerVersion is recorded by the hook but not enforced here)
CREATE OR REPLACE FUNCTION findings_guard_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.fingerprint IS DISTINCT FROM OLD.fingerprint
     OR NEW.module_id IS DISTINCT FROM OLD.module_id
     OR NEW.rule_id IS DISTINCT FROM OLD.rule_id THEN
    RAISE EXCEPTION 'findings.org_id, project_id, fingerprint, module_id and rule_id are immutable'
      USING ERRCODE = '23514';
  END IF;
  -- first_seen_audit_id is immutable, except the FK action ON DELETE SET NULL (-> NULL).
  -- audit_app has no UPDATE grant on this column, so only the FK action can null it.
  IF NEW.first_seen_audit_id IS DISTINCT FROM OLD.first_seen_audit_id
     AND NEW.first_seen_audit_id IS NOT NULL THEN
    RAISE EXCEPTION 'findings.first_seen_audit_id is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT finding_transition_allowed(OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'illegal finding transition % -> %', OLD.status, NEW.status
        USING ERRCODE = '23514';
    END IF;

    IF NEW.status = 'accepted_risk' AND NOT EXISTS (
      SELECT 1 FROM finding_events e
       WHERE e.finding_id = OLD.id AND e.org_id = OLD.org_id
         AND e.type IN ('accept_risk', 'accepted_risk')
         AND e.justification IS NOT NULL AND length(btrim(e.justification)) > 0
         AND e.created_at = now()
    ) THEN
      RAISE EXCEPTION 'accepting a risk requires a justification event in the same transaction'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.status = 'false_positive' AND NOT EXISTS (
      SELECT 1 FROM finding_events e
       WHERE e.finding_id = OLD.id AND e.org_id = OLD.org_id
         AND e.type = 'false_positive'
         AND e.justification IS NOT NULL AND length(btrim(e.justification)) > 0
         AND e.created_at = now()
    ) THEN
      RAISE EXCEPTION 'marking a false positive requires a justification event in the same transaction'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.status = 'verified_resolved' AND NOT EXISTS (
      SELECT 1 FROM finding_events e
       WHERE e.finding_id = OLD.id AND e.org_id = OLD.org_id
         AND e.type = 'verified'
         AND coalesce(e.payload ->> 'auditId', '') <> ''
         AND coalesce(e.payload ->> 'scanner', '') <> ''
         AND e.created_at = now()
    ) THEN
      RAISE EXCEPTION 'verified_resolved requires a verified event with evidence in the same transaction'
        USING ERRCODE = '23514';
    END IF;

    -- The database owns reopen_count: +1 on every entry into reopened, otherwise unchanged.
    -- A caller that also sets reopen_count + 1 is therefore not double counted.
    IF NEW.status = 'reopened' THEN
      NEW.reopen_count := OLD.reopen_count + 1;
    ELSE
      NEW.reopen_count := OLD.reopen_count;
    END IF;
    -- accepted_until only makes sense while the risk is accepted.
    IF NEW.status <> 'accepted_risk' THEN
      NEW.accepted_until := NULL;
    END IF;
  ELSE
    -- No status change: reopen_count never moves by itself.
    NEW.reopen_count := OLD.reopen_count;
    -- Terminal-ish states (false_positive, verified_resolved) keep their evidence and only
    -- move through reopened; the hook may still refresh last_seen / last_detected there.
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS findings_guard_update_trg ON findings;
CREATE TRIGGER findings_guard_update_trg
  BEFORE UPDATE ON findings
  FOR EACH ROW EXECUTE FUNCTION findings_guard_update();

-- ------------------------------------------------------------- RLS + grants
-- findings: SELECT, INSERT and a COLUMN-LEVEL UPDATE. The immutable columns (org_id,
-- project_id, fingerprint, module_id, rule_id, first_seen_audit_id, created_at, id,
-- first_detected_at) are not updatable by audit_app at all; the trigger is the second layer.
ALTER TABLE findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE findings FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON findings FROM audit_app;
GRANT SELECT, INSERT ON findings TO audit_app;
GRANT UPDATE (
  title, description, severity, severity_basis, confidence, status,
  last_seen_audit_id, last_detected_at, reopen_count, standards, cwe,
  package_ecosystem, package_name, installed_version, fixed_version,
  file_path, line, accepted_until, updated_at
) ON findings TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON findings;
CREATE POLICY tenant_isolation ON findings TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON findings;
CREATE POLICY migrator_all ON findings TO audit_migrator USING (true) WITH CHECK (true);

-- finding_occurrences (append-only)
ALTER TABLE finding_occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE finding_occurrences FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON finding_occurrences FROM audit_app;
GRANT SELECT, INSERT ON finding_occurrences TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON finding_occurrences;
CREATE POLICY tenant_isolation ON finding_occurrences TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON finding_occurrences;
CREATE POLICY migrator_all ON finding_occurrences TO audit_migrator USING (true) WITH CHECK (true);

-- finding_events (append-only; bigserial needs sequence USAGE for INSERT)
ALTER TABLE finding_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE finding_events FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON finding_events FROM audit_app;
GRANT SELECT, INSERT ON finding_events TO audit_app;
GRANT USAGE ON SEQUENCE finding_events_id_seq TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON finding_events;
CREATE POLICY tenant_isolation ON finding_events TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON finding_events;
CREATE POLICY migrator_all ON finding_events TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
