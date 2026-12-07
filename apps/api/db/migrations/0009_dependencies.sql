-- 0009_dependencies.sql
-- Sprint 5: Dependencies and SBOM module ('05').
--   1. audit_findings gains package columns (module '05' findings only; NULL for others).
--   2. The dedupe unique constraint is replaced by a unique index that also covers the package.
--   3. New append-only tables: audit_dependencies (inventory), audit_artifacts (SBOM object
--      reference), audit_dependency_scans (scan context: scanner, vulnerability DB dates,
--      per-ecosystem coverage).
-- Same RLS shape as 0003 / 0006 / 0007 / 0008. Requires PostgreSQL 15+ (NULLS NOT DISTINCT).
BEGIN;

-- ------------------------------------------------- audit_findings: package columns
-- All nullable / defaulted, so existing rows and module '06' inserts are unaffected.
ALTER TABLE audit_findings
  ADD COLUMN IF NOT EXISTS package_ecosystem text,
  ADD COLUMN IF NOT EXISTS package_name      text,
  ADD COLUMN IF NOT EXISTS installed_version text,
  ADD COLUMN IF NOT EXISTS fixed_version     text,
  ADD COLUMN IF NOT EXISTS advisory_ids      text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS cvss_score        numeric(4,1);

-- ------------------------------------------------- audit_findings: dedupe index
-- Before: UNIQUE NULLS NOT DISTINCT (audit_id, module_id, scanner, rule_id, file_path, line).
-- That collapses two different packages hit by the same CVE in the same lockfile into one
-- row (same rule_id, same file, line NULL), silently dropping a finding. The replacement adds
-- the package name and installed version. coalesce(...,'') makes the new columns behave as
-- NULLS NOT DISTINCT inside an expression index; file_path and line keep the explicit
-- NULLS NOT DISTINCT. For modules without packages both coalesces yield '' so behaviour is
-- identical to before.
-- Worker retries still use plain "INSERT ... ON CONFLICT DO NOTHING" with no conflict
-- target: without a target Postgres treats a violation of ANY unique index/constraint as a
-- conflict, so a unique index (instead of a named constraint) works unchanged.
ALTER TABLE audit_findings DROP CONSTRAINT IF EXISTS audit_findings_dedupe;
DROP INDEX IF EXISTS audit_findings_dedupe;
CREATE UNIQUE INDEX audit_findings_dedupe
  ON audit_findings (
    audit_id, module_id, scanner, rule_id, file_path, line,
    (coalesce(package_name, '')), (coalesce(installed_version, ''))
  ) NULLS NOT DISTINCT;

-- The Secrets mask CHECK (audit_findings_secret_masked, 0008) is deliberately NOT touched.
-- It starts with "module_id <> '06' OR ...", so it never applies to module '05': dependency
-- findings carry no evidence snippet (evidence_masked stays NULL) and are not subject to it.

-- Package lookups for the per-package views.
CREATE INDEX IF NOT EXISTS audit_findings_org_audit_package_idx
  ON audit_findings (org_id, audit_id, package_name)
  WHERE package_name IS NOT NULL;

-- ------------------------------------------------------- audit_dependencies
-- Package inventory of one audit (from lockfiles, via Trivy). Append-only.
CREATE TABLE IF NOT EXISTS audit_dependencies (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id     uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  ecosystem    text NOT NULL,
  name         text NOT NULL,
  version      text NOT NULL,
  relationship text NOT NULL CHECK (relationship IN ('direct', 'indirect', 'unknown')),
  licenses     text[] NOT NULL DEFAULT '{}',
  file_path    text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  -- Idempotent worker retries (INSERT ... ON CONFLICT DO NOTHING).
  UNIQUE (audit_id, ecosystem, name, version, file_path)
);
CREATE INDEX IF NOT EXISTS audit_dependencies_org_audit_idx
  ON audit_dependencies (org_id, audit_id);
CREATE INDEX IF NOT EXISTS audit_dependencies_audit_pkg_idx
  ON audit_dependencies (audit_id, ecosystem, name);

-- --------------------------------------------------------- audit_artifacts
-- Reference to a stored report object (the SBOM). The object itself lives in S3; only its
-- key, size and SHA-256 are stored here. The API takes the download key from this table,
-- never from user input.
CREATE TABLE IF NOT EXISTS audit_artifacts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id   uuid NOT NULL REFERENCES audits (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('sbom_cyclonedx')),
  object_key text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0 AND size_bytes <= 52428800),
  sha256     bytea NOT NULL CHECK (octet_length(sha256) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (audit_id, kind)
);
CREATE INDEX IF NOT EXISTS audit_artifacts_org_audit_idx
  ON audit_artifacts (org_id, audit_id);

-- ---------------------------------------------------- audit_dependency_scans
-- Scan context, one row per audit: scanner, vulnerability database dates (so freshness is
-- always visible) and the per-ecosystem coverage (assessed or not, with reason code).
-- audit_modules is intentionally left untouched.
CREATE TABLE IF NOT EXISTS audit_dependency_scans (
  audit_id         uuid PRIMARY KEY REFERENCES audits (id) ON DELETE CASCADE,
  org_id           uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  scanner          text NOT NULL,
  scanner_version  text NOT NULL,
  db_updated_at    timestamptz,
  db_downloaded_at timestamptz,
  db_version       integer,
  ecosystems       jsonb NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_dependency_scans_org_audit_idx
  ON audit_dependency_scans (org_id, audit_id);

-- ------------------------------------------- guard: parent audit (INSERT)
-- Reuse the generic 0007 function (SECURITY INVOKER): RLS hides other tenants' audits, so
-- the parent must be visible and of the same org. A plain FK would not catch org B
-- attaching rows to org A's audit.
DROP TRIGGER IF EXISTS audit_dependencies_check_parent ON audit_dependencies;
CREATE TRIGGER audit_dependencies_check_parent
  BEFORE INSERT ON audit_dependencies
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();
DROP TRIGGER IF EXISTS audit_artifacts_check_parent ON audit_artifacts;
CREATE TRIGGER audit_artifacts_check_parent
  BEFORE INSERT ON audit_artifacts
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();
DROP TRIGGER IF EXISTS audit_dependency_scans_check_parent ON audit_dependency_scans;
CREATE TRIGGER audit_dependency_scans_check_parent
  BEFORE INSERT ON audit_dependency_scans
  FOR EACH ROW EXECUTE FUNCTION audit_child_check_parent();

-- ------------------------------------------------------------- RLS + grants
-- audit_dependencies (append-only)
ALTER TABLE audit_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_dependencies FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON audit_dependencies FROM audit_app;
GRANT SELECT, INSERT ON audit_dependencies TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON audit_dependencies;
CREATE POLICY tenant_isolation ON audit_dependencies TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON audit_dependencies;
CREATE POLICY migrator_all ON audit_dependencies TO audit_migrator USING (true) WITH CHECK (true);

-- audit_artifacts (append-only)
ALTER TABLE audit_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_artifacts FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON audit_artifacts FROM audit_app;
GRANT SELECT, INSERT ON audit_artifacts TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON audit_artifacts;
CREATE POLICY tenant_isolation ON audit_artifacts TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON audit_artifacts;
CREATE POLICY migrator_all ON audit_artifacts TO audit_migrator USING (true) WITH CHECK (true);

-- audit_dependency_scans (append-only)
ALTER TABLE audit_dependency_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_dependency_scans FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON audit_dependency_scans FROM audit_app;
GRANT SELECT, INSERT ON audit_dependency_scans TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON audit_dependency_scans;
CREATE POLICY tenant_isolation ON audit_dependency_scans TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON audit_dependency_scans;
CREATE POLICY migrator_all ON audit_dependency_scans TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
