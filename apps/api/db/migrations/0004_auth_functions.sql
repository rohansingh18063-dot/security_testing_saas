-- 0004_auth_functions.sql
-- Pre-tenant flows (signup, login, session lookup) run before any org context
-- exists, so audit_app calls these SECURITY DEFINER functions instead of
-- touching users/sessions directly. They run as audit_migrator (the owner),
-- which the "migrator_all" policies from 0003 allow across tenants.
--
-- Hardening common to all five: fixed search_path (pg_catalog first, so no
-- schema can shadow built-ins), every table reference schema-qualified,
-- EXECUTE revoked from PUBLIC and granted to audit_app only.
--
-- #variable_conflict use_column: output-column names (user_id, org_id, ...)
-- would otherwise clash with column names inside the bodies. All table columns
-- are also alias-qualified.
BEGIN;

-- ---------------------------------------------------------------------------
-- auth_create_account: user + organization + owner membership + audit row.
-- Raises SQLSTATE 23505 (message 'email_already_registered') on a duplicate
-- email, compared case-insensitively. The API must map that to a response that
-- does not enable account enumeration if the product requires it.
CREATE OR REPLACE FUNCTION auth_create_account(
  p_email         text,
  p_password_hash text,
  p_org_name      text
) RETURNS TABLE (user_id uuid, org_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_email   text := lower(btrim(p_email));
  v_name    text := btrim(p_org_name);
  v_user_id uuid := gen_random_uuid();
  v_org_id  uuid := gen_random_uuid();
  v_slug    text;
BEGIN
  IF v_email IS NULL OR position('@' in v_email) <= 1 OR length(v_email) > 254 THEN
    RAISE EXCEPTION 'invalid_email' USING ERRCODE = '22023';
  END IF;
  IF p_password_hash IS NULL OR length(p_password_hash) = 0 THEN
    RAISE EXCEPTION 'invalid_password_hash' USING ERRCODE = '22023';
  END IF;
  IF v_name IS NULL OR length(v_name) < 2 OR length(v_name) > 80 THEN
    RAISE EXCEPTION 'invalid_org_name' USING ERRCODE = '22023';
  END IF;

  -- Slug: readable prefix + 8 hex chars of the org id (keeps it unique).
  v_slug := btrim(left(regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'), 40), '-');
  IF v_slug = '' THEN v_slug := 'org'; END IF;
  v_slug := v_slug || '-' || substr(replace(v_org_id::text, '-', ''), 1, 8);

  BEGIN
    INSERT INTO public.users AS u (id, email, password_hash)
    VALUES (v_user_id, v_email, p_password_hash);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'email_already_registered' USING ERRCODE = '23505';
  END;

  INSERT INTO public.organizations AS o (id, name, slug)
  VALUES (v_org_id, v_name, v_slug);

  INSERT INTO public.org_members AS m (org_id, user_id, role)
  VALUES (v_org_id, v_user_id, 'owner');

  INSERT INTO public.audit_log AS a
    (org_id, actor_user_id, actor_type, action, resource_type, resource_id)
  VALUES (v_org_id, v_user_id, 'user', 'auth.signup', 'user', v_user_id);

  RETURN QUERY SELECT v_user_id, v_org_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- auth_get_user_by_email: credentials + the user's primary org. Zero rows for
-- unknown email, disabled user, or user without a membership. password_hash
-- may be NULL (SSO-only user); the caller must treat that as "cannot log in".
-- Primary org = owner memberships first, then oldest.
CREATE OR REPLACE FUNCTION auth_get_user_by_email(p_email text)
RETURNS TABLE (user_id uuid, password_hash text, org_id uuid, role text, mfa_enabled boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT u.id, u.password_hash, m.org_id, m.role, u.mfa_enabled
  FROM public.users u
  JOIN public.org_members m ON m.user_id = u.id
  WHERE lower(u.email) = lower(btrim(p_email))
    AND u.status = 'active'
  ORDER BY (m.role = 'owner') DESC, m.created_at ASC
  LIMIT 1;
END;
$$;

-- ---------------------------------------------------------------------------
-- auth_create_session: stores the token HASH (32-byte SHA-256), stamps
-- last_login_at, writes the 'auth.login' audit row. Refuses if the user is not
-- a member of the org (SQLSTATE 42501) or the hash is not 32 bytes.
CREATE OR REPLACE FUNCTION auth_create_session(
  p_user_id    uuid,
  p_org_id     uuid,
  p_token_hash bytea,
  p_expires_at timestamptz,
  p_ip         inet,
  p_user_agent text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_session_id uuid;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
    RAISE EXCEPTION 'invalid_token_hash' USING ERRCODE = '22023';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= now() THEN
    RAISE EXCEPTION 'invalid_expiry' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.org_members m
    JOIN public.users u ON u.id = m.user_id
    WHERE m.user_id = p_user_id AND m.org_id = p_org_id AND u.status = 'active'
  ) THEN
    RAISE EXCEPTION 'not_a_member' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.sessions AS s (user_id, org_id, token_hash, expires_at, ip, user_agent)
  VALUES (p_user_id, p_org_id, p_token_hash, p_expires_at, p_ip, left(p_user_agent, 512))
  RETURNING s.id INTO v_session_id;

  UPDATE public.users AS u SET last_login_at = now() WHERE u.id = p_user_id;

  INSERT INTO public.audit_log AS a
    (org_id, actor_user_id, actor_type, action, resource_type, resource_id, ip, user_agent)
  VALUES (p_org_id, p_user_id, 'user', 'auth.login', 'session', v_session_id,
          p_ip, left(p_user_agent, 512));

  RETURN v_session_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- auth_get_session: only non-expired, non-revoked sessions whose user is still
-- active and still a member of the session's org. Role is read live from
-- org_members, so a role change or removal takes effect immediately.
-- (last_used_at is not touched here: this stays a read-only STABLE lookup.)
CREATE OR REPLACE FUNCTION auth_get_session(p_token_hash bytea)
RETURNS TABLE (session_id uuid, user_id uuid, org_id uuid, role text, expires_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT s.id, s.user_id, s.org_id, m.role, s.expires_at
  FROM public.sessions s
  JOIN public.users u       ON u.id = s.user_id AND u.status = 'active'
  JOIN public.org_members m ON m.user_id = s.user_id AND m.org_id = s.org_id
  WHERE s.token_hash = p_token_hash
    AND s.revoked_at IS NULL
    AND s.expires_at > now();
END;
$$;

-- ---------------------------------------------------------------------------
-- auth_revoke_session: idempotent logout. Unknown or already-revoked tokens are
-- silently ignored; a real revocation writes an 'auth.logout' audit row.
CREATE OR REPLACE FUNCTION auth_revoke_session(p_token_hash bytea)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_session_id uuid;
  v_user_id    uuid;
  v_org_id     uuid;
BEGIN
  UPDATE public.sessions AS s
     SET revoked_at = now()
   WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL
  RETURNING s.id, s.user_id, s.org_id INTO v_session_id, v_user_id, v_org_id;

  IF v_session_id IS NOT NULL THEN
    INSERT INTO public.audit_log AS a
      (org_id, actor_user_id, actor_type, action, resource_type, resource_id)
    VALUES (v_org_id, v_user_id, 'user', 'auth.logout', 'session', v_session_id);
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Privileges: callable by audit_app only.
REVOKE ALL ON FUNCTION auth_create_account(text, text, text)                          FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_get_user_by_email(text)                                   FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_create_session(uuid, uuid, bytea, timestamptz, inet, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_get_session(bytea)                                        FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_revoke_session(bytea)                                     FROM PUBLIC;

GRANT EXECUTE ON FUNCTION auth_create_account(text, text, text)                          TO audit_app;
GRANT EXECUTE ON FUNCTION auth_get_user_by_email(text)                                   TO audit_app;
GRANT EXECUTE ON FUNCTION auth_create_session(uuid, uuid, bytea, timestamptz, inet, text) TO audit_app;
GRANT EXECUTE ON FUNCTION auth_get_session(bytea)                                        TO audit_app;
GRANT EXECUTE ON FUNCTION auth_revoke_session(bytea)                                     TO audit_app;

COMMIT;
