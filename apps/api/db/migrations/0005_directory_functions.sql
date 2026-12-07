-- 0005_directory_functions.sql
-- Read-only lookups that need `users`, which audit_app cannot touch directly.
-- Requested by the orgs module (see REQUESTED_FUNCTIONS.md).
--
-- Same hardening as 0004: SECURITY DEFINER (owner audit_migrator), fixed
-- search_path with pg_catalog first, schema-qualified tables, EXECUTE revoked
-- from PUBLIC and granted to audit_app only.
--
-- #variable_conflict use_column: output-column names clash with column names.
BEGIN;

-- ---------------------------------------------------------------------------
-- auth_get_user_public: id + email of one user, no password hash. Zero rows for
-- an unknown id. Used by GET /v1/me (via DbService.withoutTenant).
CREATE OR REPLACE FUNCTION auth_get_user_public(p_user_id uuid)
RETURNS TABLE (user_id uuid, email text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT u.id, u.email
  FROM public.users u
  WHERE u.id = p_user_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- org_member_directory: members of one org with email and role. SAFETY: returns
-- rows only when p_org_id equals the caller's tenant context
-- (app.current_org_id). Any other org id, or no context, yields zero rows, so
-- one tenant cannot enumerate another. Call it inside withTenant.
CREATE OR REPLACE FUNCTION org_member_directory(p_org_id uuid)
RETURNS TABLE (user_id uuid, email text, role text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_ctx uuid := nullif(pg_catalog.current_setting('app.current_org_id', true), '')::uuid;
BEGIN
  IF p_org_id IS NULL OR v_ctx IS NULL OR p_org_id IS DISTINCT FROM v_ctx THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT u.id, u.email, m.role
  FROM public.org_members m
  JOIN public.users u ON u.id = m.user_id
  WHERE m.org_id = v_ctx
  ORDER BY (m.role = 'owner') DESC, m.created_at ASC;
END;
$$;

-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION auth_get_user_public(uuid)   FROM PUBLIC;
REVOKE ALL ON FUNCTION org_member_directory(uuid)   FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_get_user_public(uuid) TO audit_app;
GRANT EXECUTE ON FUNCTION org_member_directory(uuid) TO audit_app;

COMMIT;
