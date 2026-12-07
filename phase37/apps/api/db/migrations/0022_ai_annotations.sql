-- 0022_ai_annotations.sql
-- Phase 3, workstream 3c (AI triage, explanations, correlation, narratives):
--   ai_annotations  : AI-generated advice about a finding (or an audit, for narratives). APPEND-ONLY, versioned by
--                     prompt_version. It has NO column that could hold a severity, status or check outcome.
--   ai_feedback     : thumbs up/down + reason per annotation (feeds the false-positive metric). APPEND-ONLY;
--                     the latest row per (annotation, user) wins when read.
--   ai_triage_runs  : state events of the per-audit AI job (queued/running/completed/skipped/failed), so the UI can
--                     say honestly why AI content is missing. APPEND-ONLY.
-- Same RLS shape as 0019 (ENABLE + FORCE, USING + WITH CHECK on app.current_org_id, migrator_all).
-- Requires 0006 (audits), 0010 (findings). Migration number 0022 is reserved for this workstream.
BEGIN;

-- ------------------------------------------------------------ ai_annotations
CREATE TABLE IF NOT EXISTS ai_annotations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id            uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  -- NULL only for the audit-level narrative.
  finding_id          uuid REFERENCES findings (id) ON DELETE CASCADE,
  kind                text NOT NULL CHECK (kind IN ('triage', 'explanation', 'correlation', 'narrative')),
  -- Literal label, enforced here as well as in the API and UI. A row cannot be stored without it.
  label               text NOT NULL DEFAULT 'AI-generated' CHECK (label = 'AI-generated'),
  summary             text NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 4000),
  -- Extra plain-text sections and parser notes ({sections:[{heading,text}], injectionFlags:[names only]}).
  detail              jsonb NOT NULL DEFAULT '{}'
                        CHECK (jsonb_typeof(detail) = 'object' AND pg_column_size(detail) <= 30000),
  -- Triage only. A SUGGESTION: nothing reads this column to change a finding.
  suggestion          text CHECK (suggestion IN ('likely_false_positive', 'likely_real', 'needs_review')),
  -- [{file, startLine, endLine, snippetHash}]; shape is verified by the insert trigger below.
  evidence            jsonb NOT NULL DEFAULT '[]'
                        CHECK (jsonb_typeof(evidence) = 'array' AND jsonb_array_length(evidence) <= 20),
  confidence          text NOT NULL CHECK (confidence IN ('low', 'medium', 'high')),
  model               text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 200),
  prompt_version      text NOT NULL CHECK (prompt_version ~ '^[a-z_]{3,30}\.v[0-9]{1,3}$'),
  policy_tier         text NOT NULL CHECK (policy_tier IN ('zdr_only', 'standard', 'byok', 'self_hosted')),
  -- sha256 of the exact (redacted) input facts; makes retries idempotent and changed input a new row.
  input_hash          text NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  -- Correlation: the members of the group. Narrative: the findings it cites.
  related_finding_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(related_finding_ids) <= 200),
  group_key           text CHECK (group_key IS NULL OR char_length(group_key) BETWEEN 1 AND 100),
  -- users.id for an on-demand explanation, NULL for the automatic job. No FK (same reasoning as suppressions).
  created_by          uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),

  -- Shape per kind. Evidence-linked is a database rule, not only an API habit.
  CONSTRAINT ai_annotations_shape CHECK (
    (kind = 'triage'      AND finding_id IS NOT NULL AND suggestion IS NOT NULL AND jsonb_array_length(evidence) >= 1)
    OR
    (kind = 'explanation' AND finding_id IS NOT NULL AND suggestion IS NULL     AND jsonb_array_length(evidence) >= 1)
    OR
    (kind = 'correlation' AND finding_id IS NOT NULL AND suggestion IS NULL     AND jsonb_array_length(evidence) >= 1
                          AND group_key IS NOT NULL AND cardinality(related_finding_ids) >= 1)
    OR
    (kind = 'narrative'   AND finding_id IS NULL     AND suggestion IS NULL
                          AND cardinality(related_finding_ids) >= 1)
  ),
  -- Retry safety: same input, same prompt version, same subject = one row.
  CONSTRAINT ai_annotations_dedupe
    UNIQUE NULLS NOT DISTINCT (org_id, audit_id, finding_id, kind, prompt_version, input_hash)
);
CREATE INDEX IF NOT EXISTS ai_annotations_finding_idx
  ON ai_annotations (org_id, finding_id, created_at DESC) WHERE finding_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ai_annotations_audit_kind_idx
  ON ai_annotations (org_id, audit_id, kind, created_at DESC);

-- Guard on INSERT: parents are visible and of the same org (RLS hides other tenants), and each evidence element
-- has exactly the four allowed keys with sane values (so no snippet text can be stored in this column).
CREATE OR REPLACE FUNCTION ai_annotations_check_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ev jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM audits a WHERE a.id = NEW.audit_id AND a.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'audit_id must reference an audit of the same org' USING ERRCODE = '23503';
  END IF;
  IF NEW.finding_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM findings f WHERE f.id = NEW.finding_id AND f.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'finding_id must reference a finding of the same org' USING ERRCODE = '23503';
  END IF;
  FOR ev IN SELECT * FROM jsonb_array_elements(NEW.evidence) LOOP
    IF jsonb_typeof(ev) <> 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(ev)) <> 4
       OR jsonb_typeof(ev -> 'file') IS DISTINCT FROM 'string'
       OR char_length(ev ->> 'file') NOT BETWEEN 1 AND 500
       OR jsonb_typeof(ev -> 'startLine') IS DISTINCT FROM 'number'
       OR jsonb_typeof(ev -> 'endLine') IS DISTINCT FROM 'number'
       OR (ev ->> 'startLine') !~ '^[0-9]{1,7}$'
       OR (ev ->> 'endLine') !~ '^[0-9]{1,7}$'
       OR (ev ->> 'endLine')::int < (ev ->> 'startLine')::int
       OR (ev ->> 'snippetHash') IS NULL
       OR (ev ->> 'snippetHash') !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'evidence elements must be {file, startLine, endLine, snippetHash}' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS ai_annotations_insert_check ON ai_annotations;
CREATE TRIGGER ai_annotations_insert_check
  BEFORE INSERT ON ai_annotations
  FOR EACH ROW EXECUTE FUNCTION ai_annotations_check_insert();

-- Append-only, second line of defence behind the grants: no UPDATE for anyone, including the table owner.
-- (DELETE is not trapped on purpose: ON DELETE CASCADE from findings/audits/orgs must keep working for source
-- deletion and account closure.)
CREATE OR REPLACE FUNCTION ai_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '23514';
END
$$;
DROP TRIGGER IF EXISTS ai_annotations_no_update ON ai_annotations;
CREATE TRIGGER ai_annotations_no_update
  BEFORE UPDATE ON ai_annotations
  FOR EACH ROW EXECUTE FUNCTION ai_append_only();

-- --------------------------------------------------------------- ai_feedback
CREATE TABLE IF NOT EXISTS ai_feedback (
  id            bigserial PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  annotation_id uuid NOT NULL REFERENCES ai_annotations (id) ON DELETE CASCADE,
  -- users.id, set from the session by the API. No FK on purpose (global table, see suppressions).
  user_id       uuid NOT NULL,
  rating        text NOT NULL CHECK (rating IN ('up', 'down')),
  reason        text CHECK (reason IN ('wrong_verdict', 'inaccurate_evidence', 'not_helpful', 'unclear', 'other')),
  -- Screened for credentials by the API; plain text only.
  comment       text CHECK (comment IS NULL OR char_length(comment) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_feedback_down_has_reason CHECK (rating = 'up' OR reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ai_feedback_annotation_user_idx
  ON ai_feedback (org_id, annotation_id, user_id, id DESC);

CREATE OR REPLACE FUNCTION ai_feedback_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ai_annotations a WHERE a.id = NEW.annotation_id AND a.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'annotation_id must reference an annotation of the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS ai_feedback_parent_check ON ai_feedback;
CREATE TRIGGER ai_feedback_parent_check
  BEFORE INSERT ON ai_feedback
  FOR EACH ROW EXECUTE FUNCTION ai_feedback_check_parent();
DROP TRIGGER IF EXISTS ai_feedback_no_update ON ai_feedback;
CREATE TRIGGER ai_feedback_no_update
  BEFORE UPDATE ON ai_feedback
  FOR EACH ROW EXECUTE FUNCTION ai_append_only();

-- ----------------------------------------------------------- ai_triage_runs
CREATE TABLE IF NOT EXISTS ai_triage_runs (
  id          bigserial PRIMARY KEY,
  org_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id    uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  state       text NOT NULL CHECK (state IN ('queued', 'running', 'completed', 'skipped', 'failed')),
  -- Why the run was skipped or failed. Codes only, never provider text.
  reason_code text CHECK (reason_code IN
                ('feature_disabled', 'policy_blocked', 'budget_exhausted', 'queue_error', 'worker_error', 'audit_not_final')),
  -- Counters only: {triaged, explained, correlated, skippedBudget, invalidOutput}.
  counts      jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(counts) = 'object'),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_triage_runs_audit_idx ON ai_triage_runs (org_id, audit_id, id DESC);

CREATE OR REPLACE FUNCTION ai_triage_runs_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM audits a WHERE a.id = NEW.audit_id AND a.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'audit_id must reference an audit of the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS ai_triage_runs_parent_check ON ai_triage_runs;
CREATE TRIGGER ai_triage_runs_parent_check
  BEFORE INSERT ON ai_triage_runs
  FOR EACH ROW EXECUTE FUNCTION ai_triage_runs_check_parent();
DROP TRIGGER IF EXISTS ai_triage_runs_no_update ON ai_triage_runs;
CREATE TRIGGER ai_triage_runs_no_update
  BEFORE UPDATE ON ai_triage_runs
  FOR EACH ROW EXECUTE FUNCTION ai_append_only();

-- ------------------------------------------------------------- RLS + grants
-- All three tables: SELECT and INSERT only for audit_app. No UPDATE, no DELETE (cascades run as the owner).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_annotations', 'ai_feedback', 'ai_triage_runs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM audit_app', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO audit_app', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO audit_app '
      'USING (org_id = nullif(current_setting(''app.current_org_id'', true), '''')::uuid) '
      'WITH CHECK (org_id = nullif(current_setting(''app.current_org_id'', true), '''')::uuid)', t);
    EXECUTE format('DROP POLICY IF EXISTS migrator_all ON %I', t);
    EXECUTE format('CREATE POLICY migrator_all ON %I TO audit_migrator USING (true) WITH CHECK (true)', t);
  END LOOP;
END
$$;
-- bigserial sequences for the two event tables: the app role needs USAGE to insert.
GRANT USAGE ON SEQUENCE ai_feedback_id_seq, ai_triage_runs_id_seq TO audit_app;

COMMIT;
