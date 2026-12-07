-- 0029_advisory_readiness.sql  (Phase 6, builder 6a)
-- Advisory modules 14 (business-logic hypotheses), 17 (backup evidence), 18 (privacy evidence) and
-- module 21 (production-readiness policy + verdict).
--
--   advisory_business_rules  optional org-supplied business-rules text (module 14 input), append-only versions
--   advisory_evidence_items  user-supplied evidence (module 17/18): link / file / attestation, owner, date, expiry
--   advisory_signals         static code signals (file, lines, hash only; NEVER a snippet) written by the worker
--   advisory_hypotheses      module 14 hypotheses: always evidence-linked, always 'needs human review'
--   advisory_check_results   derived outcome per advisory check, with the DB-level rule: no 'passed' without evidence
--   readiness_policies       org policy versions (append-only; may only ADD blockers, see the API merge rule)
--   readiness_verdicts       one verdict per audit (append-only)
--
-- Same RLS shape as 0019: ENABLE + FORCE, USING + WITH CHECK on app.current_org_id, least-privilege grants to
-- audit_app, migrator policy for audit_migrator. Requires 0006 (projects), the audits table and 0011.
BEGIN;

-- ------------------------------------------------------------------ parent guard
-- A plain FK is checked as the table owner and would not catch org B pointing at org A's project/audit.
-- This trigger runs as the caller, so RLS hides other tenants' rows. Generic over the columns present.
CREATE OR REPLACE FUNCTION advisory_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  j jsonb := to_jsonb(NEW);
BEGIN
  IF (j->>'project_id') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM projects p WHERE p.id = (j->>'project_id')::uuid AND p.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'project_id must reference a project of the same org' USING ERRCODE = '23503';
  END IF;
  IF (j->>'audit_id') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM audits a WHERE a.id = (j->>'audit_id')::uuid AND a.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'audit_id must reference an audit of the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;

-- ----------------------------------------------------------- advisory_business_rules
CREATE TABLE IF NOT EXISTS advisory_business_rules (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id  uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  version     integer NOT NULL CHECK (version >= 1),
  -- Plain text written by a person. Treated as untrusted data by every consumer (it can reach an LLM only
  -- through the LLM gateway, which redacts first). Secrets must not be pasted here; the UI says so.
  rules_text  text NOT NULL CHECK (char_length(btrim(rules_text)) >= 1 AND char_length(rules_text) <= 20000),
  created_by  uuid NOT NULL,   -- no FK on purpose (same reason as suppressions.created_by)
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, version)
);
CREATE INDEX IF NOT EXISTS advisory_business_rules_org_project_idx
  ON advisory_business_rules (org_id, project_id, version DESC);

-- --------------------------------------------------------- advisory_evidence_items
CREATE TABLE IF NOT EXISTS advisory_evidence_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id       uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  module_id        text NOT NULL CHECK (module_id IN ('14', '17', '18')),
  -- Checklist slot this evidence answers, e.g. 'backup_restore_test'. The API validates against the known list.
  item_key         text NOT NULL CHECK (item_key ~ '^[a-z0-9_]{1,64}$'),
  kind             text NOT NULL CHECK (kind IN ('link', 'file', 'attestation')),
  title            text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  note             text CHECK (note IS NULL OR char_length(note) <= 2000),
  link_url         text CHECK (link_url IS NULL OR (
                     char_length(link_url) <= 2000
                     AND link_url ~ '^https://[^\s]+$'
                     AND link_url !~ '[[:cntrl:]]')),
  -- A file lives in object storage under this org's prefix; the API sets it from its own upload, never from input.
  object_key       text CHECK (object_key IS NULL OR (
                     char_length(object_key) <= 1000
                     AND object_key LIKE 'tenants/' || org_id::text || '/%'
                     AND position('..' in object_key) = 0)),
  attestation_text text CHECK (attestation_text IS NULL OR char_length(btrim(attestation_text)) BETWEEN 1 AND 2000),
  -- Who is accountable for the claim (a name or team label, shown as text). Not an auth identity.
  owner_label      text NOT NULL CHECK (char_length(btrim(owner_label)) BETWEEN 1 AND 120),
  evidence_date    date NOT NULL,
  -- Evidence always expires: an old restore test says little about today.
  expires_at       date NOT NULL,
  created_by       uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  revoked_at       timestamptz,
  revoked_by       uuid,
  CONSTRAINT advisory_evidence_dates CHECK (expires_at >= evidence_date),
  CONSTRAINT advisory_evidence_kind_shape CHECK (
    (kind = 'link'        AND link_url IS NOT NULL AND object_key IS NULL AND attestation_text IS NULL)
    OR (kind = 'file'     AND object_key IS NOT NULL AND link_url IS NULL AND attestation_text IS NULL)
    OR (kind = 'attestation' AND attestation_text IS NOT NULL AND link_url IS NULL AND object_key IS NULL)
  ),
  CONSTRAINT advisory_evidence_revoke_pair CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE INDEX IF NOT EXISTS advisory_evidence_org_project_idx
  ON advisory_evidence_items (org_id, project_id, module_id, item_key, created_at DESC);

-- Only "revoke" is allowed after insert, and only once; every other column is immutable.
CREATE OR REPLACE FUNCTION advisory_evidence_guard_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'evidence is already revoked' USING ERRCODE = '23514';
  END IF;
  IF NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'evidence can only be revoked, not edited' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS advisory_evidence_guard ON advisory_evidence_items;
CREATE TRIGGER advisory_evidence_guard
  BEFORE UPDATE ON advisory_evidence_items
  FOR EACH ROW EXECUTE FUNCTION advisory_evidence_guard_update();

-- --------------------------------------------------------------- advisory_signals
CREATE TABLE IF NOT EXISTS advisory_signals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id      uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  project_id    uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  module_id     text NOT NULL CHECK (module_id IN ('14', '17', '18')),
  signal_kind   text NOT NULL CHECK (signal_kind ~ '^[a-z0-9_]{1,64}$'),
  category      text NOT NULL CHECK (category ~ '^[a-z0-9_]{1,64}$'),
  file          text NOT NULL CHECK (char_length(file) BETWEEN 1 AND 500
                                     AND position('..' in file) = 0 AND file !~ '[[:cntrl:]]'),
  start_line    integer NOT NULL CHECK (start_line >= 1),
  end_line      integer NOT NULL CHECK (end_line >= start_line),
  -- sha256 of the matched line(s). The snippet itself is never stored (it could contain a secret or PII).
  snippet_hash  text NOT NULL CHECK (snippet_hash ~ '^[0-9a-f]{64}$'),
  -- Short vendor/field label chosen from a fixed vocabulary by the worker, e.g. 'segment', 'email'. No code.
  detail        text CHECK (detail IS NULL OR (char_length(detail) <= 100 AND detail ~ '^[A-Za-z0-9 ._:/-]*$')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (audit_id, module_id, signal_kind, file, start_line)
);
CREATE INDEX IF NOT EXISTS advisory_signals_audit_idx ON advisory_signals (org_id, audit_id, module_id);

-- ---------------------------------------------------------- advisory_hypotheses
CREATE TABLE IF NOT EXISTS advisory_hypotheses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id           uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  project_id         uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  dedupe_key         text NOT NULL CHECK (dedupe_key ~ '^[0-9a-f]{64}$'),
  title              text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description        text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 2000),
  category           text NOT NULL CHECK (category ~ '^[a-z0-9_]{1,64}$'),
  -- [{file, startLine, endLine, snippetHash}, ...]; at least one entry: a hypothesis without evidence is discarded.
  evidence           jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'array'
                                           AND jsonb_array_length(evidence) BETWEEN 1 AND 20),
  -- Fixed vocabulary: a hypothesis is never a finding, never 'confirmed' by a machine.
  classification     text NOT NULL DEFAULT 'hypothesis' CHECK (classification = 'hypothesis'),
  confidence         text NOT NULL CHECK (confidence IN ('low', 'medium')),
  origin             text NOT NULL CHECK (origin IN ('deterministic', 'ai_generated')),
  needs_human_review boolean NOT NULL DEFAULT true CHECK (needs_human_review),
  model              text CHECK (model IS NULL OR char_length(model) <= 100),
  prompt_version     text CHECK (prompt_version IS NULL OR char_length(prompt_version) <= 50),
  review_status      text NOT NULL DEFAULT 'unreviewed' CHECK (review_status IN ('unreviewed', 'confirmed', 'dismissed')),
  reviewed_by        uuid,
  reviewed_at        timestamptz,
  review_note        text CHECK (review_note IS NULL OR char_length(review_note) <= 1000),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (audit_id, dedupe_key),
  CONSTRAINT advisory_hyp_ai_meta CHECK (origin <> 'ai_generated' OR (model IS NOT NULL AND prompt_version IS NOT NULL)),
  CONSTRAINT advisory_hyp_review_shape CHECK (
    (review_status = 'unreviewed' AND reviewed_at IS NULL AND reviewed_by IS NULL)
    OR (review_status <> 'unreviewed' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS advisory_hypotheses_audit_idx ON advisory_hypotheses (org_id, audit_id, created_at);

-- ------------------------------------------------------- advisory_check_results
-- Mirror of what was written to check_results for modules 14/17/18, plus the evidence count that justified it.
-- The CHECKs are the database-level backstop of the rule "an advisory module can never pass without evidence".
CREATE TABLE IF NOT EXISTS advisory_check_results (
  org_id         uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id       uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  module_id      text NOT NULL CHECK (module_id IN ('14', '17', '18')),
  check_id       text NOT NULL CHECK (check_id ~ '^[a-z0-9_]{1,64}$'),
  outcome        text NOT NULL CHECK (outcome IN ('passed', 'failed', 'not_assessed', 'not_applicable', 'error')),
  reason_code    text CHECK (reason_code IS NULL OR char_length(reason_code) <= 100),
  evidence_count integer NOT NULL CHECK (evidence_count >= 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (audit_id, module_id, check_id),
  CONSTRAINT advisory_no_pass_without_evidence CHECK (outcome <> 'passed' OR evidence_count >= 1),
  -- Module 14 only produces hypotheses; a hypothesis is never a failed check.
  CONSTRAINT advisory_14_never_failed CHECK (module_id <> '14' OR outcome <> 'failed')
);

-- ------------------------------------------------------------ readiness_policies
CREATE TABLE IF NOT EXISTS readiness_policies (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  version     integer NOT NULL CHECK (version >= 1),
  -- [{moduleId, checkId, tier: 'mandatory'|'recommended'}]. The API validates shape and the "cannot weaken the
  -- built-in policy" rule; the DB bounds size and type.
  rules       jsonb NOT NULL CHECK (jsonb_typeof(rules) = 'array' AND jsonb_array_length(rules) <= 200),
  note        text CHECK (note IS NULL OR char_length(note) <= 1000),
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, version)
);

-- ----------------------------------------------------------- readiness_verdicts
CREATE TABLE IF NOT EXISTS readiness_verdicts (
  org_id                 uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id               uuid PRIMARY KEY REFERENCES audits (id) ON DELETE CASCADE,
  project_id             uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  -- e.g. 'builtin-1' or 'builtin-1+org-3': the exact policy versions used, so a verdict can be explained later.
  policy_version         text NOT NULL CHECK (char_length(policy_version) BETWEEN 1 AND 100),
  verdict                text NOT NULL CHECK (verdict IN ('not_ready', 'conditionally_ready', 'ready_based_on_assessed_scope')),
  mandatory_blockers     jsonb NOT NULL CHECK (jsonb_typeof(mandatory_blockers) = 'array'),
  recommended_gaps       jsonb NOT NULL CHECK (jsonb_typeof(recommended_gaps) = 'array'),
  unassessed_scope       jsonb NOT NULL CHECK (jsonb_typeof(unassessed_scope) = 'array'),
  assessed_check_count   integer NOT NULL CHECK (assessed_check_count >= 0),
  computed_at            timestamptz NOT NULL DEFAULT now(),
  -- Backstop of the pure function's invariants: no blockers, nothing mandatory unassessed, something assessed.
  CONSTRAINT readiness_not_ready_with_blockers CHECK (
    verdict = 'not_ready' OR jsonb_array_length(mandatory_blockers) = 0),
  CONSTRAINT readiness_ready_needs_assessment CHECK (
    verdict <> 'ready_based_on_assessed_scope' OR (assessed_check_count >= 1 AND jsonb_array_length(recommended_gaps) = 0))
);

-- ----------------------------------------------------------- parent guard triggers
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['advisory_business_rules', 'advisory_evidence_items', 'advisory_signals',
                           'advisory_hypotheses', 'advisory_check_results', 'readiness_verdicts'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_parent_check', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION advisory_check_parent()',
                   t || '_parent_check', t);
  END LOOP;
END
$$;

-- ------------------------------------------------------------- RLS + grants
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['advisory_business_rules', 'advisory_evidence_items', 'advisory_signals',
                           'advisory_hypotheses', 'advisory_check_results', 'readiness_policies',
                           'readiness_verdicts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM audit_app', t);
    -- Append-only by default: SELECT + INSERT. No DELETE anywhere.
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

-- The only UPDATEs: revoke evidence (once), and a human reviewing a hypothesis.
GRANT UPDATE (revoked_at, revoked_by) ON advisory_evidence_items TO audit_app;
GRANT UPDATE (review_status, reviewed_by, reviewed_at, review_note) ON advisory_hypotheses TO audit_app;

COMMIT;
