-- 0003_rls_policies.sql
-- Row-level security + exact grants for audit_app.
--
-- Tenant key: current_setting('app.current_org_id', true). The nullif() turns
-- both "never set" (NULL) and "was set earlier in this connection, now reset"
-- ('' in Postgres) into NULL, so the uuid cast cannot error and `org_id = NULL`
-- matches nothing: no context => zero visible rows, writes rejected.
--
-- FORCE ROW LEVEL SECURITY applies the policies to the table owner too.
-- audit_migrator (owner) therefore gets an explicit permissive policy
-- ("migrator_all"); that is how the SECURITY DEFINER auth_* functions (which
-- run as audit_migrator) and seed/test scripts work across tenants. audit_app
-- never matches those policies.
BEGIN;

-- ---------------------------------------------------------------- users
-- Global table. Defense in depth: RLS on with no audit_app policy, plus no
-- grants. audit_app can only reach users through the auth_* functions.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON users FROM audit_app;
DROP POLICY IF EXISTS migrator_all ON users;
CREATE POLICY migrator_all ON users TO audit_migrator USING (true) WITH CHECK (true);

-- --------------------------------------------------------- organizations
-- App may read and rename its own org; creation is signup-only (function).
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON organizations FROM audit_app;
GRANT SELECT, UPDATE ON organizations TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON organizations;
CREATE POLICY tenant_isolation ON organizations TO audit_app
  USING      (id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON organizations;
CREATE POLICY migrator_all ON organizations TO audit_migrator USING (true) WITH CHECK (true);

-- ----------------------------------------------------------- org_members
ALTER TABLE org_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_members FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON org_members FROM audit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON org_members TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON org_members;
CREATE POLICY tenant_isolation ON org_members TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON org_members;
CREATE POLICY migrator_all ON org_members TO audit_migrator USING (true) WITH CHECK (true);

-- -------------------------------------------------------------- sessions
-- Sessions are created/revoked only through auth_* functions; the app may just
-- read its own org's rows (e.g. a future "active sessions" screen).
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON sessions FROM audit_app;
GRANT SELECT ON sessions TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON sessions;
CREATE POLICY tenant_isolation ON sessions FOR SELECT TO audit_app
  USING (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON sessions;
CREATE POLICY migrator_all ON sessions TO audit_migrator USING (true) WITH CHECK (true);

-- -------------------------------------------------------------- projects
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON projects FROM audit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON projects TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON projects;
CREATE POLICY tenant_isolation ON projects TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON projects;
CREATE POLICY migrator_all ON projects TO audit_migrator USING (true) WITH CHECK (true);

-- ------------------------------------------------------------- audit_log
-- Append-only for the app: SELECT + INSERT grants and policies only. Without an
-- UPDATE/DELETE grant (and policy) those statements fail for audit_app.
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON audit_log FROM audit_app;
GRANT SELECT, INSERT ON audit_log TO audit_app;
DROP POLICY IF EXISTS tenant_select ON audit_log;
CREATE POLICY tenant_select ON audit_log FOR SELECT TO audit_app
  USING (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS tenant_insert ON audit_log;
CREATE POLICY tenant_insert ON audit_log FOR INSERT TO audit_app
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON audit_log;
CREATE POLICY migrator_all ON audit_log TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
