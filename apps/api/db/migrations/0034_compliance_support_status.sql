-- 0034_compliance_support_status.sql   (Phase 7d, owner key 7d-compliance-public)
-- Four small areas, one migration:
--   A. support_access_grants / support_access_actions : consent-based, time-limited, scoped, revocable support access.
--      TENANT tables (org_id + RLS). Expiry is enforced IN THE DATABASE (support_access_authorize), not by the app.
--   B. status_components / status_incidents / status_incident_updates : public status page data. GLOBAL, no tenant data.
--   C. compliance_evidence / compliance_assessments : SOC 2 READINESS evidence records of the operator. GLOBAL, no tenant data.
--      Nothing in here asserts compliance or certification; it records evidence and gaps.
-- Requires 0001..0003 (roles, organizations, audit_log with its tenant_select/tenant_insert/migrator_all policies).
-- Same hardening as 0016: fixed search_path with pg_catalog first, schema-qualified tables inside SECURITY DEFINER
-- functions, EXECUTE revoked from PUBLIC and granted to audit_app only.
BEGIN;

-- Generic guard: rows of an append-only table can never be changed or removed, not even by the owner role.
CREATE OR REPLACE FUNCTION p7d_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '23001';  -- restrict_violation
END
$$;

-- =====================================================================================================
-- A. Support access
-- =====================================================================================================
-- A grant is created by a customer owner. Default state of every org is: NO row = NO access.
-- The allowed scopes are an explicit allow-list. Source code, secret values and report bodies are NOT grantable:
-- there is deliberately no scope for them (adding one needs a new migration plus a review).
CREATE TABLE IF NOT EXISTS support_access_grants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Plain FK (no CASCADE), like audit_log: these rows are a trail, so deleting an org that has support history is
  -- refused rather than silently erasing the trail (the guard triggers below would block a cascade anyway).
  org_id      uuid NOT NULL REFERENCES organizations (id),
  granted_by  uuid NOT NULL,                      -- no FK: users is global and unreadable by audit_app (as audit_log)
  -- Optional: restrict the grant to one named staff member (the label used by the staff token). NULL = any support staff.
  staff_id    text CHECK (staff_id IS NULL OR staff_id ~ '^[A-Za-z0-9_.@-]{1,64}$'),
  ticket_ref  text CHECK (ticket_ref IS NULL OR length(ticket_ref) BETWEEN 1 AND 64),
  reason      text NOT NULL CHECK (length(reason) BETWEEN 10 AND 500),
  scopes      text[] NOT NULL CHECK (
                cardinality(scopes) BETWEEN 1 AND 4
                AND scopes <@ ARRAY['audit_metadata', 'findings_metadata', 'audit_log_read', 'configuration_read']::text[]),
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- Hard cap: a grant lives at most 7 days. Shorter is the customer's choice; longer needs a new grant.
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  revoked_by  uuid,
  CONSTRAINT support_grants_window CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days'),
  CONSTRAINT support_grants_revoke_pair CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE INDEX IF NOT EXISTS support_access_grants_org_idx ON support_access_grants (org_id, expires_at DESC);

-- Only revoked_at / revoked_by may ever change, and only once (NULL -> value). Applies to every role.
CREATE OR REPLACE FUNCTION support_grants_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'support_access_grants rows cannot be deleted' USING ERRCODE = '23001';
  END IF;
  IF OLD.revoked_at IS NOT NULL
     OR NEW.id IS DISTINCT FROM OLD.id OR NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.granted_by IS DISTINCT FROM OLD.granted_by OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
     OR NEW.ticket_ref IS DISTINCT FROM OLD.ticket_ref OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.scopes IS DISTINCT FROM OLD.scopes OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'a support access grant can only be revoked, once' USING ERRCODE = '23001';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS support_grants_guard_trg ON support_access_grants;
CREATE TRIGGER support_grants_guard_trg BEFORE UPDATE OR DELETE ON support_access_grants
  FOR EACH ROW EXECUTE FUNCTION support_grants_guard();

-- Every use of (or denied attempt to use) access. Written ONLY by support_access_authorize(); the customer reads it.
CREATE TABLE IF NOT EXISTS support_access_actions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id),
  grant_id     uuid REFERENCES support_access_grants (id),       -- NULL when denied for lack of any grant
  staff_id      text NOT NULL CHECK (staff_id ~ '^[A-Za-z0-9_.@-]{1,64}$'),
  scope         text NOT NULL CHECK (length(scope) BETWEEN 1 AND 40),
  action        text NOT NULL CHECK (action ~ '^[a-z_]{1,60}$'),
  resource_type text CHECK (resource_type IS NULL OR resource_type ~ '^[a-z_]{1,40}$'),
  resource_id   uuid,
  outcome       text NOT NULL CHECK (outcome IN ('allowed', 'denied')),
  denial_reason text CHECK (denial_reason IS NULL OR denial_reason IN ('no_active_grant', 'scope_not_granted', 'invalid_request')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_actions_denial_pair CHECK ((outcome = 'denied') = (denial_reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS support_access_actions_org_idx ON support_access_actions (org_id, created_at DESC);
DROP TRIGGER IF EXISTS support_actions_append_only ON support_access_actions;
CREATE TRIGGER support_actions_append_only BEFORE UPDATE OR DELETE ON support_access_actions
  FOR EACH ROW EXECUTE FUNCTION p7d_append_only();

-- RLS: grants. Customer (audit_app, tenant context) may read, create, and revoke (column-level UPDATE). No DELETE.
ALTER TABLE support_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_access_grants FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON support_access_grants FROM audit_app;
GRANT SELECT, INSERT ON support_access_grants TO audit_app;
GRANT UPDATE (revoked_at, revoked_by) ON support_access_grants TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON support_access_grants;
CREATE POLICY tenant_isolation ON support_access_grants TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON support_access_grants;   -- the SECURITY DEFINER functions run as the owner
CREATE POLICY migrator_all ON support_access_grants TO audit_migrator USING (true) WITH CHECK (true);

-- RLS: actions. Customer reads only; rows are inserted by the definer function (owner), never by audit_app.
ALTER TABLE support_access_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_access_actions FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON support_access_actions FROM audit_app;
GRANT SELECT ON support_access_actions TO audit_app;
DROP POLICY IF EXISTS tenant_select ON support_access_actions;
CREATE POLICY tenant_select ON support_access_actions FOR SELECT TO audit_app
  USING (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON support_access_actions;
CREATE POLICY migrator_all ON support_access_actions TO audit_migrator USING (true) WITH CHECK (true);

-- The ONLY door for staff. Cross-tenant by design (staff have no org context), so it is narrow:
--  * decides allow/deny from the grant row with now() evaluated by Postgres (expiry cannot be bypassed by the app);
--  * ALWAYS records the attempt in support_access_actions AND in the customer's audit_log (actor_type 'support');
--  * returns a verdict instead of raising, so the denial record is committed rather than rolled back.
CREATE OR REPLACE FUNCTION support_access_authorize(
  p_org uuid, p_staff text, p_scope text, p_action text, p_resource_type text DEFAULT NULL, p_resource_id uuid DEFAULT NULL)
RETURNS TABLE (allowed boolean, grant_id uuid, reason text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_grant   uuid;
  v_reason  text;
  v_any     boolean;
BEGIN
  IF p_org IS NULL OR p_staff IS NULL OR p_staff !~ '^[A-Za-z0-9_.@-]{1,64}$'
     OR p_scope IS NULL OR length(p_scope) NOT BETWEEN 1 AND 40
     OR p_action IS NULL OR p_action !~ '^[a-z_]{1,60}$'
     OR (p_resource_type IS NOT NULL AND p_resource_type !~ '^[a-z_]{1,40}$')
     OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_org AND o.deleted_at IS NULL) THEN
    -- Nothing to attach a record to (unknown org) or malformed input: deny without writing.
    RETURN QUERY SELECT false, NULL::uuid, 'invalid_request'::text;
    RETURN;
  END IF;

  SELECT g.id INTO v_grant
    FROM public.support_access_grants g
   WHERE g.org_id = p_org
     AND g.revoked_at IS NULL
     AND g.expires_at > now()                                   -- expiry enforced here, in the database
     AND p_scope = ANY (g.scopes)
     AND (g.staff_id IS NULL OR g.staff_id = p_staff)
   ORDER BY g.expires_at DESC
   LIMIT 1;

  IF v_grant IS NOT NULL THEN
    v_reason := NULL;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM public.support_access_grants g
       WHERE g.org_id = p_org AND g.revoked_at IS NULL AND g.expires_at > now()
         AND (g.staff_id IS NULL OR g.staff_id = p_staff)) INTO v_any;
    v_reason := CASE WHEN v_any THEN 'scope_not_granted' ELSE 'no_active_grant' END;
  END IF;

  INSERT INTO public.support_access_actions
    (org_id, grant_id, staff_id, scope, action, resource_type, resource_id, outcome, denial_reason)
  VALUES
    (p_org, v_grant, p_staff, p_scope, p_action, p_resource_type, p_resource_id,
     CASE WHEN v_grant IS NULL THEN 'denied' ELSE 'allowed' END, v_reason);

  -- Visible to the customer in their normal audit log. Metadata holds labels only, never customer data.
  INSERT INTO public.audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
  VALUES (p_org, NULL, 'support',
          CASE WHEN v_grant IS NULL THEN 'support_access.denied' ELSE 'support_access.used' END,
          'support_access', v_grant,
          jsonb_build_object('staff', p_staff, 'scope', p_scope, 'action', p_action,
                             'resource_type', p_resource_type, 'resource_id', p_resource_id, 'reason', v_reason));

  RETURN QUERY SELECT (v_grant IS NOT NULL), v_grant, v_reason;
END;
$$;
REVOKE ALL ON FUNCTION support_access_authorize(uuid, text, text, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION support_access_authorize(uuid, text, text, text, text, uuid) TO audit_app;

-- First read operation staff can perform: the customer's own audit log, METADATA ONLY (no ip, no user agent, no
-- metadata json). Re-checks the grant itself (a revoke or expiry between authorize and read yields zero rows) but
-- does not log again: the authorize call is the record. Requires scope 'audit_log_read'.
CREATE OR REPLACE FUNCTION support_read_audit_log(p_org uuid, p_staff text, p_limit integer DEFAULT 100)
RETURNS TABLE (id uuid, action text, actor_type text, resource_type text, resource_id uuid, created_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  IF p_org IS NULL OR p_staff IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.support_access_grants g
        WHERE g.org_id = p_org AND g.revoked_at IS NULL AND g.expires_at > now()
          AND 'audit_log_read' = ANY (g.scopes)
          AND (g.staff_id IS NULL OR g.staff_id = p_staff)) THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT a.id, a.action, a.actor_type, a.resource_type, a.resource_id, a.created_at
    FROM public.audit_log a
   WHERE a.org_id = p_org
   ORDER BY a.created_at DESC
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500);
END;
$$;
REVOKE ALL ON FUNCTION support_read_audit_log(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION support_read_audit_log(uuid, text, integer) TO audit_app;

-- =====================================================================================================
-- B. Public status page (global, no tenant data, no secrets). Posted by hand by staff.
-- =====================================================================================================
CREATE TABLE IF NOT EXISTS status_components (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key         text NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9_-]{2,40}$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  description text NOT NULL CHECK (length(description) BETWEEN 2 AND 300),
  sort_order  integer NOT NULL DEFAULT 100
);

CREATE TABLE IF NOT EXISTS status_incidents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title         text NOT NULL CHECK (length(title) BETWEEN 3 AND 140),
  impact        text NOT NULL CHECK (impact IN ('maintenance', 'degraded', 'partial_outage', 'major_outage')),
  status        text NOT NULL CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved')),
  component_keys text[] NOT NULL CHECK (cardinality(component_keys) BETWEEN 1 AND 10),
  started_at    timestamptz NOT NULL DEFAULT now(),
  resolved_at   timestamptz,
  created_by    text NOT NULL CHECK (created_by ~ '^[A-Za-z0-9_.@-]{1,64}$'),
  CONSTRAINT status_incident_resolved_pair CHECK ((status = 'resolved') = (resolved_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS status_incidents_started_idx ON status_incidents (started_at DESC);

CREATE TABLE IF NOT EXISTS status_incident_updates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id uuid NOT NULL REFERENCES status_incidents (id),
  status      text NOT NULL CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved')),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  posted_by   text NOT NULL CHECK (posted_by ~ '^[A-Za-z0-9_.@-]{1,64}$'),
  posted_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS status_incident_updates_incident_idx ON status_incident_updates (incident_id, posted_at);
DROP TRIGGER IF EXISTS status_updates_append_only ON status_incident_updates;
CREATE TRIGGER status_updates_append_only BEFORE UPDATE OR DELETE ON status_incident_updates
  FOR EACH ROW EXECUTE FUNCTION p7d_append_only();

-- Incidents are never deleted; only status/resolved_at move forward (a resolved incident cannot be reopened:
-- post a new incident instead, so the public history stays honest).
CREATE OR REPLACE FUNCTION status_incidents_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'status_incidents rows cannot be deleted' USING ERRCODE = '23001';
  END IF;
  IF OLD.status = 'resolved'
     OR NEW.id IS DISTINCT FROM OLD.id OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.impact IS DISTINCT FROM OLD.impact OR NEW.component_keys IS DISTINCT FROM OLD.component_keys
     OR NEW.started_at IS DISTINCT FROM OLD.started_at OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'only the status of an unresolved incident can change' USING ERRCODE = '23001';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS status_incidents_guard_trg ON status_incidents;
CREATE TRIGGER status_incidents_guard_trg BEFORE UPDATE OR DELETE ON status_incidents
  FOR EACH ROW EXECUTE FUNCTION status_incidents_guard();

-- RLS. These tables hold no tenant data, so the policy is "the app role may do what its grants allow".
-- Grants are the real limit: no DELETE anywhere, UPDATE only of two incident columns.
-- Who may WRITE is decided by the API (staff token), not by Postgres: documented in the integration note.
ALTER TABLE status_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE status_components FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON status_components FROM audit_app;
GRANT SELECT ON status_components TO audit_app;
DROP POLICY IF EXISTS app_read ON status_components;
CREATE POLICY app_read ON status_components FOR SELECT TO audit_app USING (true);
DROP POLICY IF EXISTS migrator_all ON status_components;
CREATE POLICY migrator_all ON status_components TO audit_migrator USING (true) WITH CHECK (true);

ALTER TABLE status_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE status_incidents FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON status_incidents FROM audit_app;
GRANT SELECT, INSERT ON status_incidents TO audit_app;
GRANT UPDATE (status, resolved_at) ON status_incidents TO audit_app;
DROP POLICY IF EXISTS app_rw ON status_incidents;
CREATE POLICY app_rw ON status_incidents TO audit_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS migrator_all ON status_incidents;
CREATE POLICY migrator_all ON status_incidents TO audit_migrator USING (true) WITH CHECK (true);

ALTER TABLE status_incident_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE status_incident_updates FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON status_incident_updates FROM audit_app;
GRANT SELECT, INSERT ON status_incident_updates TO audit_app;
DROP POLICY IF EXISTS app_rw ON status_incident_updates;
CREATE POLICY app_rw ON status_incident_updates TO audit_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS migrator_all ON status_incident_updates;
CREATE POLICY migrator_all ON status_incident_updates TO audit_migrator USING (true) WITH CHECK (true);

-- Real components of this product (not demo data). Names are plain language. Editable only by a later migration.
INSERT INTO status_components (key, name, description, sort_order) VALUES
  ('web_app',       'Web application',     'The website where you sign in and read results.', 10),
  ('api',           'API',                 'The service behind the website. Needed for every action.', 20),
  ('audit_workers', 'Audit runs',          'The workers that run scans and checks on your code.', 30),
  ('github',        'GitHub integration',  'Reading repositories through the GitHub App.', 40),
  ('reports',       'Reports and exports', 'Creating and downloading reports.', 50)
ON CONFLICT (key) DO NOTHING;

-- =====================================================================================================
-- C. SOC 2 readiness evidence (global, operator-side). Records pointers to evidence, never the evidence itself.
-- =====================================================================================================
-- The control catalogue lives in code (packages/shared/src/compliance.ts, versioned); control_id is validated
-- by the API against it. Evidence rows are append-only: a correction is a new row with supersedes_id set.
CREATE TABLE IF NOT EXISTS compliance_evidence (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  control_id    text NOT NULL CHECK (control_id ~ '^[A-Z]{2,4}-[0-9]{2}$'),
  kind          text NOT NULL CHECK (kind IN ('audit_log_export', 'access_review', 'change_record', 'restore_test',
                  'policy_document', 'training_record', 'vendor_review', 'incident_record', 'pentest_report',
                  'config_snapshot', 'other')),
  title         text NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  description   text CHECK (description IS NULL OR length(description) <= 1000),
  owner         text NOT NULL CHECK (length(owner) BETWEEN 2 AND 80),          -- accountable person or role
  collected_at  timestamptz NOT NULL,
  valid_until   timestamptz,                                                    -- NULL = does not expire on its own
  -- WHERE the artifact is kept (internal doc URL or storage path). Never paste the artifact or any secret here.
  location_ref  text NOT NULL CHECK (length(location_ref) BETWEEN 3 AND 500),
  supersedes_id uuid REFERENCES compliance_evidence (id),
  recorded_by   text NOT NULL CHECK (recorded_by ~ '^[A-Za-z0-9_.@-]{1,64}$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT compliance_evidence_dates CHECK (valid_until IS NULL OR valid_until > collected_at),
  CONSTRAINT compliance_evidence_not_future CHECK (collected_at <= created_at + interval '1 day')
);
CREATE INDEX IF NOT EXISTS compliance_evidence_control_idx ON compliance_evidence (control_id, collected_at DESC);
DROP TRIGGER IF EXISTS compliance_evidence_append_only ON compliance_evidence;
CREATE TRIGGER compliance_evidence_append_only BEFORE UPDATE OR DELETE ON compliance_evidence
  FOR EACH ROW EXECUTE FUNCTION p7d_append_only();

-- A saved gap assessment: the generated rows as they were on that date (so history cannot be rewritten).
CREATE TABLE IF NOT EXISTS compliance_assessments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  catalogue_version text NOT NULL CHECK (length(catalogue_version) BETWEEN 1 AND 40),
  generated_by      text NOT NULL CHECK (generated_by ~ '^[A-Za-z0-9_.@-]{1,64}$'),
  summary           jsonb NOT NULL CHECK (jsonb_typeof(summary) = 'object'),
  rows              jsonb NOT NULL CHECK (jsonb_typeof(rows) = 'array'),
  created_at        timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS compliance_assessments_append_only ON compliance_assessments;
CREATE TRIGGER compliance_assessments_append_only BEFORE UPDATE OR DELETE ON compliance_assessments
  FOR EACH ROW EXECUTE FUNCTION p7d_append_only();

ALTER TABLE compliance_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance_evidence FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON compliance_evidence FROM audit_app;
GRANT SELECT, INSERT ON compliance_evidence TO audit_app;           -- append-only: no UPDATE, no DELETE
DROP POLICY IF EXISTS app_rw ON compliance_evidence;
CREATE POLICY app_rw ON compliance_evidence TO audit_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS migrator_all ON compliance_evidence;
CREATE POLICY migrator_all ON compliance_evidence TO audit_migrator USING (true) WITH CHECK (true);

ALTER TABLE compliance_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance_assessments FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON compliance_assessments FROM audit_app;
GRANT SELECT, INSERT ON compliance_assessments TO audit_app;
DROP POLICY IF EXISTS app_rw ON compliance_assessments;
CREATE POLICY app_rw ON compliance_assessments TO audit_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS migrator_all ON compliance_assessments;
CREATE POLICY migrator_all ON compliance_assessments TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
