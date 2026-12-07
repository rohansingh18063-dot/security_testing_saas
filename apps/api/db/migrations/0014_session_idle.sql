-- 0014_session_idle.sql
-- Idle timeout for sessions: a session unused for more than 30 minutes is
-- rejected by auth_get_session (the guard then answers 401). Activity refreshes
-- sessions.last_seen_at, but at most once per minute per session so a busy page
-- does not turn every request into a write.
--
-- auth_get_session was STABLE and read-only (0004). It now writes, so it is
-- VOLATILE (the default; STABLE is deliberately omitted). Signature, owner
-- (SECURITY DEFINER runs as the migrating owner), search_path hardening and
-- grants are unchanged from 0004. CREATE OR REPLACE keeps existing grants, but
-- they are restated below so the file is correct on its own.
--
-- Existing sessions get last_seen_at = migration time (column default), so
-- nobody is logged out by deploying this migration; the idle clock starts then.
BEGIN;

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION auth_get_session(p_token_hash bytea)
RETURNS TABLE (session_id uuid, user_id uuid, org_id uuid, role text, expires_at timestamptz)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_session_id uuid;
  v_user_id    uuid;
  v_org_id     uuid;
  v_role       text;
  v_expires_at timestamptz;
BEGIN
  SELECT s.id, s.user_id, s.org_id, m.role, s.expires_at
    INTO v_session_id, v_user_id, v_org_id, v_role, v_expires_at
  FROM public.sessions s
  JOIN public.users u       ON u.id = s.user_id AND u.status = 'active'
  JOIN public.org_members m ON m.user_id = s.user_id AND m.org_id = s.org_id
  WHERE s.token_hash = p_token_hash
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND s.last_seen_at > now() - interval '30 minutes';   -- idle limit

  -- Unknown, revoked, expired, idle, disabled user or removed member: zero rows.
  IF v_session_id IS NULL THEN
    RETURN;
  END IF;

  -- Touch at most once per minute (the predicate makes concurrent calls cheap no-ops).
  UPDATE public.sessions AS s
     SET last_seen_at = now()
   WHERE s.id = v_session_id
     AND s.last_seen_at < now() - interval '1 minute';

  RETURN QUERY SELECT v_session_id, v_user_id, v_org_id, v_role, v_expires_at;
END;
$$;

REVOKE ALL ON FUNCTION auth_get_session(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_get_session(bytea) TO audit_app;

COMMIT;
