-- 0037_org_compliance_evidence.sql
-- Customer-side SOC 2 READINESS evidence, one row per piece of evidence an organisation OWNER records about the
-- organisation's own controls. TENANT table (org_id + RLS). The operator-wide table compliance_evidence (0034) stays
-- global and staff-only; the two never mix, so a customer endpoint can never return operator or other-org rows.
-- Everything here is CUSTOMER-ATTESTED: a reference (https link) plus an optional note, never an uploaded artifact.
-- Nothing asserts that a control works or that anyone is compliant, certified or attested.
-- Append-only (same pattern as 0034): corrections are new rows with supersedes_id. Requires 0001..0003, 0034 (p7d_append_only).
BEGIN;

CREATE TABLE IF NOT EXISTS org_compliance_evidence (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id),
  control_id    text NOT NULL CHECK (control_id ~ '^[A-Z]{2,4}-[0-9]{2}$'),
  kind          text NOT NULL CHECK (kind IN ('audit_log_export', 'access_review', 'change_record', 'restore_test',
                  'policy_document', 'training_record', 'vendor_review', 'incident_record', 'pentest_report',
                  'config_snapshot', 'other')),
  title         text NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  description   text CHECK (description IS NULL OR length(description) <= 1000),
  collected_at  timestamptz NOT NULL,
  valid_until   timestamptz,
  location_ref  text NOT NULL CHECK (length(location_ref) BETWEEN 8 AND 500 AND location_ref ~ '^https://'),
  supersedes_id uuid REFERENCES org_compliance_evidence (id),
  recorded_by   uuid NOT NULL,                      -- no FK: users is global and unreadable by audit_app (as audit_log)
  attestation   text NOT NULL DEFAULT 'customer_attested' CHECK (attestation = 'customer_attested'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT org_compliance_evidence_dates CHECK (valid_until IS NULL OR valid_until > collected_at),
  CONSTRAINT org_compliance_evidence_not_future CHECK (collected_at <= created_at + interval '1 day')
);
CREATE INDEX IF NOT EXISTS org_compliance_evidence_org_idx ON org_compliance_evidence (org_id, control_id, collected_at DESC);

DROP TRIGGER IF EXISTS org_compliance_evidence_append_only ON org_compliance_evidence;
CREATE TRIGGER org_compliance_evidence_append_only BEFORE UPDATE OR DELETE ON org_compliance_evidence
  FOR EACH ROW EXECUTE FUNCTION p7d_append_only();

ALTER TABLE org_compliance_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_compliance_evidence FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON org_compliance_evidence FROM audit_app;
GRANT SELECT, INSERT ON org_compliance_evidence TO audit_app;      -- append-only: no UPDATE, no DELETE
DROP POLICY IF EXISTS tenant_isolation ON org_compliance_evidence;
CREATE POLICY tenant_isolation ON org_compliance_evidence TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON org_compliance_evidence;
CREATE POLICY migrator_all ON org_compliance_evidence TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
