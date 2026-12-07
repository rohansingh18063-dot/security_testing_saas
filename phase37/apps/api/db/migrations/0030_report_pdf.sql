-- 0030_report_pdf.sql  (Phase 6, key 6b-pdf-breadth)
-- PDF reports.
--   1. reports.format may now be 'pdf' (the CHECK from 0012 is replaced; nothing else about reports changes).
--   2. report_pdf_meta: facts about one rendered PDF. Append-only (SELECT, INSERT only), so what a PDF said about
--      its own scope cannot be edited later. Several CHECKs make the product rules database-enforced:
--        - limitations_on_first_page and masking_applied must be true;
--        - statement_kind = 'nothing_assessed' exactly when no module was assessed (a zero-module PDF can never be
--          recorded as an assessed one, and vice versa);
--        - findings_listed <= findings_total and truncation is explicit.
-- Same RLS shape as 0012: ENABLE + FORCE, USING + WITH CHECK on app.current_org_id, migrator policy.
BEGIN;

-- ------------------------------------------------- reports.format accepts 'pdf'
-- The 0012 CHECK is an inline column constraint, so its generated name is normally reports_format_check. Find it by
-- definition instead of trusting the name, so a renamed constraint cannot leave 'pdf' rejected.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'reports'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%format%'
  LOOP
    EXECUTE format('ALTER TABLE reports DROP CONSTRAINT %I', c.conname);
  END LOOP;
END
$$;
ALTER TABLE reports ADD CONSTRAINT reports_format_check
  CHECK (format IN ('html', 'json', 'csv', 'pdf'));

-- -------------------------------------------------------------- report_pdf_meta
CREATE TABLE IF NOT EXISTS report_pdf_meta (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                    uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- One meta row per PDF report. Deleted with the report by the migrator-owned retention sweep.
  report_id                 uuid NOT NULL UNIQUE REFERENCES reports (id) ON DELETE CASCADE,
  audit_id                  uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  renderer                  text NOT NULL CHECK (renderer IN ('builtin-pdf')),
  renderer_version          text NOT NULL CHECK (renderer_version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  page_count                integer NOT NULL CHECK (page_count >= 1 AND page_count <= 5000),
  statement_kind            text NOT NULL CHECK (statement_kind IN ('nothing_assessed', 'partial', 'assessed_scope')),
  assessed_module_count     integer NOT NULL CHECK (assessed_module_count >= 0),
  not_assessed_module_count integer NOT NULL CHECK (not_assessed_module_count >= 0),
  findings_total            integer NOT NULL CHECK (findings_total >= 0),
  findings_listed           integer NOT NULL CHECK (findings_listed >= 0),
  findings_truncated        boolean NOT NULL,
  limitations_on_first_page boolean NOT NULL CHECK (limitations_on_first_page),
  masking_applied           boolean NOT NULL CHECK (masking_applied),
  created_at                timestamptz NOT NULL DEFAULT now(),
  CHECK (findings_listed <= findings_total),
  CHECK (findings_truncated = (findings_listed < findings_total)),
  -- 'nothing_assessed' <=> zero assessed modules. Never a clean-looking record for an empty audit.
  CHECK ((statement_kind = 'nothing_assessed') = (assessed_module_count = 0)),
  -- 'assessed_scope' means nothing was left unassessed.
  CHECK (statement_kind <> 'assessed_scope' OR not_assessed_module_count = 0)
);
CREATE INDEX IF NOT EXISTS report_pdf_meta_org_audit_idx ON report_pdf_meta (org_id, audit_id);

-- --------------------------------------------------- guard: parents are visible
-- Plain FKs are checked as the table owner (RLS bypassed), so org B could point at org A's report or audit.
-- This SECURITY INVOKER trigger runs as the caller: RLS hides other tenants' rows, and org ids must match.
CREATE OR REPLACE FUNCTION report_pdf_meta_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM reports r
     WHERE r.id = NEW.report_id AND r.org_id = NEW.org_id AND r.audit_id = NEW.audit_id AND r.format = 'pdf'
  ) THEN
    RAISE EXCEPTION 'report_id must reference a PDF report of the same org and audit'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS report_pdf_meta_check_parent_trg ON report_pdf_meta;
CREATE TRIGGER report_pdf_meta_check_parent_trg
  BEFORE INSERT ON report_pdf_meta
  FOR EACH ROW EXECUTE FUNCTION report_pdf_meta_check_parent();

-- ------------------------------------------------------------- RLS + grants
ALTER TABLE report_pdf_meta ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_pdf_meta FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON report_pdf_meta FROM audit_app;
GRANT SELECT, INSERT ON report_pdf_meta TO audit_app;   -- append-only: no UPDATE, no DELETE
DROP POLICY IF EXISTS tenant_isolation ON report_pdf_meta;
CREATE POLICY tenant_isolation ON report_pdf_meta TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON report_pdf_meta;
CREATE POLICY migrator_all ON report_pdf_meta TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
