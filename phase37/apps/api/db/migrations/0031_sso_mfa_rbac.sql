-- 0031_sso_mfa_rbac.sql  (Phase 7a: OIDC SSO, enforced MFA, custom roles)
-- Runs as audit_migrator. Needs 0002 (org tables, audit_log), 0003 (policies), 0004 (auth functions),
-- 0013 (users.mfa_enabled mirror).
--
-- Pattern (same as 0003/0013):
--  * Tenant tables: RLS ENABLE + FORCE, one tenant policy with USING and WITH CHECK on
--    app.current_org_id, plus migrator_all so the SECURITY DEFINER functions (which run as
--    audit_migrator) work across tenants. audit_app gets only the grants it needs.
--  * Pre-session tables (sso_login_states): audit_app has NO grants; it reaches them only through the
--    definer functions below, because the callback has no user/session yet.
--  * Every definer function: fixed search_path (pg_catalog first), schema-qualified tables,
--    EXECUTE revoked from PUBLIC and granted to audit_app only.
--  * Secrets are stored only as AES-256-GCM ciphertext written by the app (SSO_ENCRYPTION_KEY).
--    The database never sees a plaintext client secret, code verifier or nonce.
BEGIN;

-- ============================================================ org_roles (custom roles)
CREATE TABLE IF NOT EXISTS org_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 40),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  -- Permission ids from the code catalogue (packages/shared/src/rbac.ts). The API validates every id
  -- and re-filters on read; the DB only bounds the size.
  permissions text[] NOT NULL DEFAULT '{}' CHECK (cardinality(permissions) <= 64),
  created_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS org_roles_org_name_uq ON org_roles (org_id, lower(name));

DROP TRIGGER IF EXISTS org_roles_set_updated_at ON org_roles;
CREATE TRIGGER org_roles_set_updated_at BEFORE UPDATE ON org_roles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE org_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_roles FORCE ROW LEVEL SECURITY;
REVOKE ALL ON org_roles FROM audit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON org_roles TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON org_roles;
CREATE POLICY tenant_isolation ON org_roles TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON org_roles;
CREATE POLICY migrator_all ON org_roles TO audit_migrator USING (true) WITH CHECK (true);

-- A member carries at most one custom role, and only the 'member' base role may (owner = everything).
-- The composite FK pins the role to the SAME org; RESTRICT blocks deleting a role that is in use.
ALTER TABLE org_members ADD COLUMN IF NOT EXISTS custom_role_id uuid;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'org_members_custom_role_fk') THEN
    ALTER TABLE org_members
      ADD CONSTRAINT org_members_custom_role_fk
      FOREIGN KEY (org_id, custom_role_id) REFERENCES org_roles (org_id, id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'org_members_custom_role_member_only') THEN
    ALTER TABLE org_members
      ADD CONSTRAINT org_members_custom_role_member_only
      CHECK (custom_role_id IS NULL OR role = 'member');
  END IF;
END $$;

-- ------------------------------------------------ last-owner protection (DB backstop)
-- An organisation can never be left without an owner by UPDATE or DELETE of an owner membership.
-- SECURITY DEFINER so the count ignores RLS. FOR UPDATE on the owner rows serialises two concurrent
-- demotions: the second sees the first's committed change and is refused.
-- Cascades from deleting the organisation itself are allowed (the org row is already gone).
CREATE OR REPLACE FUNCTION org_members_guard_last_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.role = 'owner' AND (TG_OP = 'DELETE' OR NEW.role <> 'owner') THEN
    IF EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = OLD.org_id) THEN
      PERFORM 1 FROM public.org_members m
        WHERE m.org_id = OLD.org_id AND m.role = 'owner' FOR UPDATE;
      IF NOT EXISTS (
        SELECT 1 FROM public.org_members m
        WHERE m.org_id = OLD.org_id AND m.role = 'owner' AND m.id <> OLD.id
      ) THEN
        RAISE EXCEPTION 'last_owner' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION org_members_guard_last_owner() FROM PUBLIC;

DROP TRIGGER IF EXISTS org_members_guard_last_owner ON org_members;
CREATE TRIGGER org_members_guard_last_owner
  BEFORE UPDATE OF role OR DELETE ON org_members
  FOR EACH ROW EXECUTE FUNCTION org_members_guard_last_owner();

-- ------------------------------------------------ owner-creation backstop (DB level)
-- Only an existing owner may make someone an owner, when the writer is the app role. SECURITY INVOKER
-- on purpose: inside the auth_* / sso_* definer functions current_user is audit_migrator, so signup and
-- the owner-checked flows are unaffected; a bug in the API that skips the service check is not.
-- app.current_user_id is set by DbService.withTenant.
CREATE OR REPLACE FUNCTION org_members_guard_owner_grant()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor uuid := nullif(current_setting('app.current_user_id', true), '')::uuid;
BEGIN
  IF current_user = 'audit_app'
     AND NEW.role = 'owner'
     AND (TG_OP = 'INSERT' OR OLD.role <> 'owner') THEN
    IF v_actor IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.org_members a
      WHERE a.org_id = NEW.org_id AND a.user_id = v_actor AND a.role = 'owner'
    ) THEN
      RAISE EXCEPTION 'owner_required' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION org_members_guard_owner_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION org_members_guard_owner_grant() TO audit_app;

DROP TRIGGER IF EXISTS org_members_guard_owner_grant ON org_members;
CREATE TRIGGER org_members_guard_owner_grant
  BEFORE INSERT OR UPDATE OF role ON org_members
  FOR EACH ROW EXECUTE FUNCTION org_members_guard_owner_grant();

-- ============================================================ org_sso_config
CREATE TABLE IF NOT EXISTS org_sso_config (
  org_id                 uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  issuer                 text NOT NULL CHECK (issuer LIKE 'https://%' AND length(issuer) <= 300),
  client_id              text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 200),
  client_secret_enc      bytea NOT NULL,                 -- iv(12) | ciphertext | tag(16), AAD = org_id
  -- Endpoints taken from the issuer's discovery document at SAVE time (SSRF-checked then), so the
  -- login path never fetches an address that was not validated.
  authorization_endpoint text NOT NULL CHECK (authorization_endpoint LIKE 'https://%'),
  token_endpoint         text NOT NULL CHECK (token_endpoint LIKE 'https://%'),
  jwks_uri               text NOT NULL CHECK (jwks_uri LIKE 'https://%'),
  token_auth_method      text NOT NULL DEFAULT 'client_secret_basic'
                         CHECK (token_auth_method IN ('client_secret_basic', 'client_secret_post')),
  allowed_domains       text[] NOT NULL CHECK (cardinality(allowed_domains) BETWEEN 1 AND 20),
  jit_enabled            boolean NOT NULL DEFAULT true,
  accept_idp_mfa         boolean NOT NULL DEFAULT false,
  enabled                boolean NOT NULL DEFAULT false,
  enforce_sso            boolean NOT NULL DEFAULT false,
  -- Set by a real test sign-in of an owner through THIS configuration; cleared on any change to it.
  verified_at            timestamptz,
  verified_by            uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_by             uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  -- Lock-out guard in the schema: password sign-in cannot be disabled by a configuration that was never
  -- proven to work.
  CONSTRAINT org_sso_enforce_needs_verified CHECK (NOT enforce_sso OR (enabled AND verified_at IS NOT NULL))
);
DROP TRIGGER IF EXISTS org_sso_config_set_updated_at ON org_sso_config;
CREATE TRIGGER org_sso_config_set_updated_at BEFORE UPDATE ON org_sso_config
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE org_sso_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_sso_config FORCE ROW LEVEL SECURITY;
REVOKE ALL ON org_sso_config FROM audit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON org_sso_config TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON org_sso_config;
CREATE POLICY tenant_isolation ON org_sso_config TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON org_sso_config;
CREATE POLICY migrator_all ON org_sso_config TO audit_migrator USING (true) WITH CHECK (true);

-- ============================================================ org_sso_identities
-- Links (org, issuer, subject) to a user. Matching is by the IdP's stable `sub`, never by email alone
-- once linked, so an email change or reassignment at the IdP cannot take over another account.
CREATE TABLE IF NOT EXISTS org_sso_identities (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  issuer        text NOT NULL,
  subject       text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  email_at_link text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz,
  UNIQUE (org_id, issuer, subject),
  UNIQUE (org_id, user_id)
);
CREATE INDEX IF NOT EXISTS org_sso_identities_user_idx ON org_sso_identities (user_id);

ALTER TABLE org_sso_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_sso_identities FORCE ROW LEVEL SECURITY;
REVOKE ALL ON org_sso_identities FROM audit_app;
-- Rows are created only by sso_complete_login / sso_link_for_verification; the app may read and unlink.
GRANT SELECT, DELETE ON org_sso_identities TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON org_sso_identities;
CREATE POLICY tenant_isolation ON org_sso_identities TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON org_sso_identities;
CREATE POLICY migrator_all ON org_sso_identities TO audit_migrator USING (true) WITH CHECK (true);

-- ============================================================ sso_login_states (pre-session)
CREATE TABLE IF NOT EXISTS sso_login_states (
  state_hash   bytea PRIMARY KEY CHECK (octet_length(state_hash) = 32),  -- SHA-256 of the state value
  org_id       uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- {code_verifier, nonce} as AES-256-GCM ciphertext, AAD = state_hash.
  secrets_enc  bytea NOT NULL,
  purpose      text NOT NULL CHECK (purpose IN ('login', 'verify')),
  initiator_user_id uuid REFERENCES users (id) ON DELETE CASCADE,        -- set for 'verify'
  return_to    text NOT NULL DEFAULT '/' CHECK (length(return_to) <= 200),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz,
  CHECK ((purpose = 'verify') = (initiator_user_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS sso_login_states_expires_idx ON sso_login_states (expires_at);

ALTER TABLE sso_login_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE sso_login_states FORCE ROW LEVEL SECURITY;
REVOKE ALL ON sso_login_states FROM audit_app;   -- definer functions only
DROP POLICY IF EXISTS migrator_all ON sso_login_states;
CREATE POLICY migrator_all ON sso_login_states TO audit_migrator USING (true) WITH CHECK (true);

-- ============================================================ org_mfa_policy
CREATE TABLE IF NOT EXISTS org_mfa_policy (
  org_id         uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  required       boolean NOT NULL DEFAULT false,
  grace_days     integer NOT NULL DEFAULT 7 CHECK (grace_days BETWEEN 0 AND 30),
  enforced_since timestamptz,
  grace_ends_at  timestamptz,
  updated_by     uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT required OR (enforced_since IS NOT NULL AND grace_ends_at IS NOT NULL))
);
ALTER TABLE org_mfa_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_mfa_policy FORCE ROW LEVEL SECURITY;
REVOKE ALL ON org_mfa_policy FROM audit_app;
GRANT SELECT, INSERT, UPDATE ON org_mfa_policy TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON org_mfa_policy;
CREATE POLICY tenant_isolation ON org_mfa_policy TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON org_mfa_policy;
CREATE POLICY migrator_all ON org_mfa_policy TO audit_migrator USING (true) WITH CHECK (true);

-- ============================================================ functions
-- #variable_conflict use_column: output-column names clash with column names.

-- sso_org_by_slug: org id for an SSO login start. Zero rows unless SSO is configured AND enabled
-- (callers answer the same generic error for unknown and not-enabled).
CREATE OR REPLACE FUNCTION sso_org_by_slug(p_slug text)
RETURNS TABLE (org_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT o.id
  FROM public.organizations o
  JOIN public.org_sso_config c ON c.org_id = o.id AND c.enabled
  WHERE o.slug = p_slug AND o.deleted_at IS NULL;
END;
$$;

-- sso_login_config: everything the login/callback legs need for one org (includes the encrypted secret).
CREATE OR REPLACE FUNCTION sso_login_config(p_org_id uuid)
RETURNS TABLE (
  issuer text, client_id text, client_secret_enc bytea, authorization_endpoint text,
  token_endpoint text, jwks_uri text, token_auth_method text, allowed_domains text[],
  jit_enabled boolean, accept_idp_mfa boolean, enabled boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT c.issuer, c.client_id, c.client_secret_enc, c.authorization_endpoint, c.token_endpoint,
         c.jwks_uri, c.token_auth_method, c.allowed_domains, c.jit_enabled, c.accept_idp_mfa, c.enabled
  FROM public.org_sso_config c
  WHERE c.org_id = p_org_id;
END;
$$;

-- sso_state_create: stores one login attempt. Also drops states that expired more than an hour ago.
CREATE OR REPLACE FUNCTION sso_state_create(
  p_state_hash bytea, p_org_id uuid, p_secrets_enc bytea, p_purpose text,
  p_initiator uuid, p_return_to text, p_ttl_seconds integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_ttl_seconds IS NULL OR p_ttl_seconds < 30 OR p_ttl_seconds > 1800 THEN
    RAISE EXCEPTION 'invalid_ttl' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.sso_login_states s WHERE s.expires_at < now() - interval '1 hour';
  INSERT INTO public.sso_login_states
    (state_hash, org_id, secrets_enc, purpose, initiator_user_id, return_to, expires_at)
  VALUES
    (p_state_hash, p_org_id, p_secrets_enc, p_purpose, p_initiator, left(p_return_to, 200),
     now() + make_interval(secs => p_ttl_seconds));
END;
$$;

-- sso_state_consume: single use. The UPDATE ... WHERE consumed_at IS NULL makes replay of a callback
-- impossible even under concurrency (one of two racing requests gets zero rows).
CREATE OR REPLACE FUNCTION sso_state_consume(p_state_hash bytea)
RETURNS TABLE (org_id uuid, secrets_enc bytea, purpose text, initiator_user_id uuid, return_to text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  UPDATE public.sso_login_states s
     SET consumed_at = now()
   WHERE s.state_hash = p_state_hash AND s.consumed_at IS NULL AND s.expires_at > now()
  RETURNING s.org_id, s.secrets_enc, s.purpose, s.initiator_user_id, s.return_to;
END;
$$;

-- sso_audit: append a failure/diagnostic row from the pre-session callback. Allow-listed actions only,
-- so the function cannot be used to forge other audit entries.
CREATE OR REPLACE FUNCTION sso_audit(p_org_id uuid, p_action text, p_metadata jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_action NOT IN ('sso.login_failed', 'sso.verify_failed') THEN
    RAISE EXCEPTION 'action_not_allowed' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.audit_log (org_id, actor_type, action, resource_type, metadata)
  VALUES (p_org_id, 'system', p_action, 'sso', coalesce(p_metadata, '{}'::jsonb));
END;
$$;

-- sso_complete_login: the identity decision, atomic. All validation is repeated here (defence in depth):
-- configuration enabled and issuer matches, email verified, domain on the allowlist.
--
-- ACCOUNT-TAKEOVER RULES (users is a GLOBAL table, so an org's IdP must not be able to claim any email):
--  1. A known identity (org, issuer, sub) signs in as its linked user. Email is ignored from then on.
--  2. No identity yet: an existing user is linked ONLY if already a member of THIS org and that user has no
--     other identity here. A user who exists but is not a member -> 'account_exists_elsewhere'.
--  3. No user at all: created only when jit_enabled, always as plain 'member' (never owner), no password.
--  4. A removed member keeps no access: identity without membership -> 'not_a_member' (no auto re-add).
CREATE OR REPLACE FUNCTION sso_complete_login(
  p_org_id uuid, p_issuer text, p_subject text, p_email text, p_email_verified boolean
) RETURNS TABLE (user_id uuid, role text, mfa_enabled boolean, jit_created boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_cfg     public.org_sso_config%ROWTYPE;
  v_email   text := lower(btrim(coalesce(p_email, '')));
  v_user    uuid;
  v_status  text;
  v_role    text;
  v_mfa     boolean;
  v_created boolean := false;
BEGIN
  SELECT c.* INTO v_cfg FROM public.org_sso_config c WHERE c.org_id = p_org_id AND c.enabled;
  IF NOT FOUND OR v_cfg.issuer <> p_issuer THEN
    RAISE EXCEPTION 'sso_not_available' USING ERRCODE = '42501';
  END IF;
  IF p_subject IS NULL OR length(p_subject) = 0 OR length(p_subject) > 255 THEN
    RAISE EXCEPTION 'id_token_invalid' USING ERRCODE = '22023';
  END IF;
  IF array_length(string_to_array(v_email, '@'), 1) IS DISTINCT FROM 2 OR v_email LIKE '@%' THEN
    RAISE EXCEPTION 'email_missing' USING ERRCODE = '22023';
  END IF;
  IF p_email_verified IS NOT TRUE THEN
    RAISE EXCEPTION 'email_not_verified' USING ERRCODE = '42501';
  END IF;
  IF split_part(v_email, '@', 2) <> ALL (v_cfg.allowed_domains) THEN
    RAISE EXCEPTION 'domain_not_allowed' USING ERRCODE = '42501';
  END IF;

  SELECT i.user_id INTO v_user FROM public.org_sso_identities i
   WHERE i.org_id = p_org_id AND i.issuer = p_issuer AND i.subject = p_subject;

  IF FOUND THEN
    SELECT u.status, m.role, u.mfa_enabled INTO v_status, v_role, v_mfa
      FROM public.users u
      LEFT JOIN public.org_members m ON m.user_id = u.id AND m.org_id = p_org_id
     WHERE u.id = v_user;
    IF v_role IS NULL THEN RAISE EXCEPTION 'not_a_member' USING ERRCODE = '42501'; END IF;
  ELSE
    SELECT u.id, u.status, u.mfa_enabled INTO v_user, v_status, v_mfa
      FROM public.users u WHERE lower(u.email) = v_email;
    IF FOUND THEN
      SELECT m.role INTO v_role FROM public.org_members m WHERE m.org_id = p_org_id AND m.user_id = v_user;
      IF v_role IS NULL THEN RAISE EXCEPTION 'account_exists_elsewhere' USING ERRCODE = '42501'; END IF;
      IF EXISTS (SELECT 1 FROM public.org_sso_identities i WHERE i.org_id = p_org_id AND i.user_id = v_user) THEN
        -- Already linked to a different IdP subject: same email is not proof of identity.
        RAISE EXCEPTION 'account_exists_elsewhere' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NOT v_cfg.jit_enabled THEN RAISE EXCEPTION 'jit_disabled' USING ERRCODE = '42501'; END IF;
      v_user := gen_random_uuid();
      INSERT INTO public.users (id, email, password_hash, email_verified_at)
        VALUES (v_user, v_email, NULL, now());
      INSERT INTO public.org_members (org_id, user_id, role) VALUES (p_org_id, v_user, 'member');
      v_status := 'active'; v_role := 'member'; v_mfa := false; v_created := true;
      INSERT INTO public.audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
        VALUES (p_org_id, v_user, 'user', 'sso.jit_provisioned', 'user', v_user,
                jsonb_build_object('domain', split_part(v_email, '@', 2)));
    END IF;
    INSERT INTO public.org_sso_identities (org_id, user_id, issuer, subject, email_at_link)
      VALUES (p_org_id, v_user, p_issuer, p_subject, v_email);
    INSERT INTO public.audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id)
      VALUES (p_org_id, v_user, 'user', 'sso.identity_linked', 'user', v_user);
  END IF;

  IF v_status <> 'active' THEN RAISE EXCEPTION 'user_disabled' USING ERRCODE = '42501'; END IF;

  UPDATE public.org_sso_identities i SET last_login_at = now()
   WHERE i.org_id = p_org_id AND i.issuer = p_issuer AND i.subject = p_subject;
  INSERT INTO public.audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
    VALUES (p_org_id, v_user, 'user', 'sso.login_succeeded', 'user', v_user,
            jsonb_build_object('jit', v_created));
  RETURN QUERY SELECT v_user, v_role, v_mfa, v_created;
END;
$$;

-- sso_link_for_verification: the owner's TEST sign-in. Never creates a user. The IdP identity must carry the
-- same verified email as the initiating owner, who must be an owner of the org. On success the identity is
-- linked (so the owner can still sign in once SSO is enforced) and the configuration is marked verified.
CREATE OR REPLACE FUNCTION sso_link_for_verification(
  p_org_id uuid, p_user_id uuid, p_issuer text, p_subject text, p_email text, p_email_verified boolean
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_cfg   public.org_sso_config%ROWTYPE;
  v_email text := lower(btrim(coalesce(p_email, '')));
BEGIN
  SELECT c.* INTO v_cfg FROM public.org_sso_config c WHERE c.org_id = p_org_id;
  IF NOT FOUND OR v_cfg.issuer <> p_issuer THEN RAISE EXCEPTION 'sso_not_available' USING ERRCODE = '42501'; END IF;
  IF p_email_verified IS NOT TRUE THEN RAISE EXCEPTION 'email_not_verified' USING ERRCODE = '42501'; END IF;
  IF split_part(v_email, '@', 2) <> ALL (v_cfg.allowed_domains) THEN
    RAISE EXCEPTION 'domain_not_allowed' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members m JOIN public.users u ON u.id = m.user_id
     WHERE m.org_id = p_org_id AND m.user_id = p_user_id AND m.role = 'owner'
       AND u.status = 'active' AND lower(u.email) = v_email
  ) THEN
    RAISE EXCEPTION 'verify_user_mismatch' USING ERRCODE = '42501';
  END IF;
  -- One identity per user per org: refuse a different subject than the one already linked.
  IF EXISTS (SELECT 1 FROM public.org_sso_identities i
              WHERE i.org_id = p_org_id AND i.user_id = p_user_id
                AND (i.issuer <> p_issuer OR i.subject <> p_subject)) THEN
    RAISE EXCEPTION 'verify_user_mismatch' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.org_sso_identities (org_id, user_id, issuer, subject, email_at_link)
    VALUES (p_org_id, p_user_id, p_issuer, p_subject, v_email)
    ON CONFLICT (org_id, issuer, subject) DO UPDATE SET last_login_at = now();
  UPDATE public.org_sso_config c SET verified_at = now(), verified_by = p_user_id WHERE c.org_id = p_org_id;
  INSERT INTO public.audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id)
    VALUES (p_org_id, p_user_id, 'user', 'sso.verified', 'sso', NULL);
END;
$$;

-- auth_login_policy: one read for both the sign-in path and per-request session checks.
-- Zero rows for a non-member or disabled user.
CREATE OR REPLACE FUNCTION auth_login_policy(p_user_id uuid, p_org_id uuid)
RETURNS TABLE (role text, sso_enforced boolean, mfa_required boolean, grace_ends_at timestamptz, mfa_enabled boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT m.role,
         coalesce(s.enforce_sso, false),
         coalesce(p.required, false),
         p.grace_ends_at,
         u.mfa_enabled
  FROM public.org_members m
  JOIN public.users u ON u.id = m.user_id AND u.status = 'active'
  LEFT JOIN public.org_sso_config s ON s.org_id = m.org_id
  LEFT JOIN public.org_mfa_policy p ON p.org_id = m.org_id
  WHERE m.org_id = p_org_id AND m.user_id = p_user_id;
END;
$$;

-- ============================================================ grants (functions)
REVOKE ALL ON FUNCTION sso_org_by_slug(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION sso_login_config(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION sso_state_create(bytea, uuid, bytea, text, uuid, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION sso_state_consume(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION sso_audit(uuid, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION sso_complete_login(uuid, text, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION sso_link_for_verification(uuid, uuid, text, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_login_policy(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sso_org_by_slug(text) TO audit_app;
GRANT EXECUTE ON FUNCTION sso_login_config(uuid) TO audit_app;
GRANT EXECUTE ON FUNCTION sso_state_create(bytea, uuid, bytea, text, uuid, text, integer) TO audit_app;
GRANT EXECUTE ON FUNCTION sso_state_consume(bytea) TO audit_app;
GRANT EXECUTE ON FUNCTION sso_audit(uuid, text, jsonb) TO audit_app;
GRANT EXECUTE ON FUNCTION sso_complete_login(uuid, text, text, text, boolean) TO audit_app;
GRANT EXECUTE ON FUNCTION sso_link_for_verification(uuid, uuid, text, text, text, boolean) TO audit_app;
GRANT EXECUTE ON FUNCTION auth_login_policy(uuid, uuid) TO audit_app;

COMMIT;
