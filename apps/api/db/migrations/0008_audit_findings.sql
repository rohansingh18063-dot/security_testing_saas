-- 0008_audit_findings.sql
-- Sprint 4: normalized scanner findings. Append-only (SELECT, INSERT only for audit_app).
-- Principle: no secret value may be stored. For module '06' (Secrets) a CHECK constraint
-- rejects any evidence that is not the fixed mask (optionally preceded by a public rule
-- prefix of at most 4 chars), and rejects titles/descriptions that look like a secret.
-- This is layer (c) of four: the adapter drops values, the shared validator rejects them,
-- this constraint rejects them, and the API mapper / web UI re-check on output.
-- Same RLS shape as 0003 / 0006 / 0007. Requires PostgreSQL 15+ (NULLS NOT DISTINCT).
BEGIN;

CREATE TABLE IF NOT EXISTS audit_findings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id        uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  module_id       text NOT NULL,
  scanner         text NOT NULL,
  scanner_version text NOT NULL,
  rule_id         text NOT NULL,
  title           text NOT NULL,
  description     text,
  severity        text NOT NULL
                  CHECK (severity IN ('critical', 'high', 'medium', 'low', 'info')),
  confidence      text NOT NULL
                  CHECK (confidence IN ('confirmed', 'likely', 'potential', 'fp_candidate')),
  file_path       text,
  line            integer,
  end_line        integer,
  cwe             text[] NOT NULL DEFAULT '{}',
  evidence_masked text,
  created_at      timestamptz NOT NULL DEFAULT now(),

  -- Idempotent inserts for worker retries (INSERT ... ON CONFLICT DO NOTHING).
  -- NULLS NOT DISTINCT makes two findings without file_path/line collide as well.
  CONSTRAINT audit_findings_dedupe
    UNIQUE NULLS NOT DISTINCT (audit_id, module_id, scanner, rule_id, file_path, line),

  -- Secrets module: evidence must be exactly [<=4 public prefix chars] + 12 asterisks.
  -- "evidence_masked IS NOT NULL" is explicit because a CHECK passes on NULL.
  -- The 20+ char run test mirrors containsLikelySecret() in @audit/shared (coarser:
  -- the database rejects any long token-like run in title or description).
  CONSTRAINT audit_findings_secret_masked CHECK (
    module_id <> '06'
    OR (
      evidence_masked IS NOT NULL
      AND evidence_masked ~ '^[A-Za-z0-9_-]{0,4}\*{12}$'
      AND title !~ '[A-Za-z0-9+/=_-]{20,}'
      AND coalesce(description, '') !~ '[A-Za-z0-9+/=_-]{20,}'
    )
  )
);

CREATE INDEX IF NOT EXISTS audit_findings_org_audit_module_idx
  ON audit_findings (org_id, audit_id, module_id);
CREATE INDEX IF NOT EXISTS audit_findings_org_created_idx
  ON audit_findings (org_id, created_at DESC);

-- ------------------------------------------- guard: parent audit (INSERT)
-- A plain FK is checked as the table owner, so org B could attach a finding labelled with
-- its own org_id to org A's audit. Reuse the 0007 trigger function (SECURITY INVOKER):
-- RLS hides other tenants' audits, so the parent must be visible and of the same org.
DROP TRIGGER IF EXISTS audit_findings_check_parent ON audit_findings;
CREATE TRIGGER audit_findings_check_parent
  BEFORE INSERT ON audit_findings
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();

-- ------------------------------------------------------------- RLS + grants
ALTER TABLE audit_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_findings FORCE  ROW LEVEL SECURITY;
-- Append-only: no UPDATE or DELETE for the app role.
REVOKE ALL ON audit_findings FROM audit_app;
GRANT SELECT, INSERT ON audit_findings TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON audit_findings;
CREATE POLICY tenant_isolation ON audit_findings TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON audit_findings;
CREATE POLICY migrator_all ON audit_findings TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
