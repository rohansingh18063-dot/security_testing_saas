-- 0013_mfa.sql
-- TOTP multi-factor authentication storage (docs/09 account security).
-- user_mfa and user_mfa_recovery are GLOBAL per-user tables (no org_id, like users):
-- audit_app has NO direct privileges on them. It reaches them only through the
-- SECURITY DEFINER auth_mfa_* functions below, which run as audit_migrator and
-- are allowed through RLS by the "migrator_all" policies (same pattern as 0003/0004).
--
-- The TOTP secret is stored AES-256-GCM encrypted by the app (MFA_ENCRYPTION_KEY);
-- recovery codes are stored only as HMAC-SHA256 hashes. Neither is ever readable
-- in plaintext by the database.
--
-- Hardening common to all functions: fixed search_path (pg_catalog first), all
-- table references schema-qualified, EXECUTE revoked from PUBLIC, granted to audit_app.
-- #variable_conflict use_column: output-column names clash with column names.
BEGIN;

CREATE TABLE IF NOT EXISTS user_mfa (
  user_id        uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  secret_enc     bytea NOT NULL,                    -- iv(12) | ciphertext | tag(16)
  enabled        boolean NOT NULL DEFAULT false,    -- false = enrolment started, not yet verified
  last_used_step bigint NOT NULL DEFAULT 0,         -- highest accepted TOTP step: blocks replay
  created_at     timestamptz NOT NULL DEFAULT now(),
  enabled_at     timestamptz
);

CREATE TABLE IF NOT EXISTS user_mfa_recovery (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash  bytea NOT NULL CHECK (octet_length(code_hash) = 32),
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, code_hash)
);
CREATE INDEX IF NOT EXISTS user_mfa_recovery_user_idx ON user_mfa_recovery (user_id);

-- Default privileges would grant audit_app DML on new tables: remove it explicitly.
REVOKE ALL ON user_mfa FROM audit_app;
REVOKE ALL ON user_mfa_recovery FROM audit_app;

ALTER TABLE user_mfa ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_mfa FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON user_mfa;
CREATE POLICY migrator_all ON user_mfa TO audit_migrator USING (true) WITH CHECK (true);

ALTER TABLE user_mfa_recovery ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_mfa_recovery FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON user_mfa_recovery;
CREATE POLICY migrator_all ON user_mfa_recovery TO audit_migrator USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- auth_mfa_get: the encrypted secret + state. Zero rows if the user never started enrolment.
CREATE OR REPLACE FUNCTION auth_mfa_get(p_user_id uuid)
RETURNS TABLE (secret_enc bytea, enabled boolean, last_used_step bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT m.secret_enc, m.enabled, m.last_used_step
  FROM public.user_mfa m
  WHERE m.user_id = p_user_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- auth_mfa_begin: start (or restart) enrolment with a fresh encrypted secret.
-- Refuses when MFA is already enabled (SQLSTATE 55000): disable first.
CREATE OR REPLACE FUNCTION auth_mfa_begin(p_user_id uuid, p_secret_enc bytea)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  IF p_secret_enc IS NULL OR octet_length(p_secret_enc) < 29 THEN
    RAISE EXCEPTION 'invalid_secret' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id AND u.status = 'active') THEN
    RAISE EXCEPTION 'unknown_user' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_mfa m WHERE m.user_id = p_user_id AND m.enabled) THEN
    RAISE EXCEPTION 'mfa_already_enabled' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.user_mfa AS m (user_id, secret_enc, enabled, last_used_step, created_at, enabled_at)
  VALUES (p_user_id, p_secret_enc, false, 0, now(), NULL)
  ON CONFLICT (user_id) DO UPDATE
    SET secret_enc = EXCLUDED.secret_enc, enabled = false, last_used_step = 0,
        created_at = now(), enabled_at = NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- auth_mfa_enable: finish enrolment after the app verified a code for step p_step.
-- Also mirrors the flag into users.mfa_enabled, which auth_get_user_by_email reads at login.
-- Raises 55000 when there is no pending enrolment.
CREATE OR REPLACE FUNCTION auth_mfa_enable(p_user_id uuid, p_step bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  UPDATE public.user_mfa AS m
     SET enabled = true, enabled_at = now(), last_used_step = p_step
   WHERE m.user_id = p_user_id AND m.enabled = false AND p_step > m.last_used_step;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_pending_enrolment' USING ERRCODE = '55000';
  END IF;
  UPDATE public.users AS u SET mfa_enabled = true WHERE u.id = p_user_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- auth_mfa_consume_step: atomic anti-replay. True only when MFA is enabled and p_step is
-- strictly greater than the last accepted step; the row lock makes concurrent
-- submissions of the same code race to exactly one winner.
CREATE OR REPLACE FUNCTION auth_mfa_consume_step(p_user_id uuid, p_step bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  UPDATE public.user_mfa AS m
     SET last_used_step = p_step
   WHERE m.user_id = p_user_id AND m.enabled AND p_step > m.last_used_step;
  RETURN FOUND;
END;
$$;

-- ---------------------------------------------------------------------------
-- auth_mfa_set_recovery: replace ALL recovery codes with the given hashes (32 bytes each).
CREATE OR REPLACE FUNCTION auth_mfa_set_recovery(p_user_id uuid, p_hashes bytea[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  IF p_hashes IS NULL OR cardinality(p_hashes) = 0 THEN
    RAISE EXCEPTION 'invalid_hashes' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_mfa m WHERE m.user_id = p_user_id) THEN
    RAISE EXCEPTION 'no_mfa_row' USING ERRCODE = '55000';
  END IF;
  DELETE FROM public.user_mfa_recovery r WHERE r.user_id = p_user_id;
  INSERT INTO public.user_mfa_recovery AS r (user_id, code_hash)
  SELECT p_user_id, h FROM unnest(p_hashes) AS h
  ON CONFLICT (user_id, code_hash) DO NOTHING;
END;
$$;

-- ---------------------------------------------------------------------------
-- auth_mfa_use_recovery: single use. True when an unused code with this hash existed
-- (and MFA is enabled) and has now been marked used.
CREATE OR REPLACE FUNCTION auth_mfa_use_recovery(p_user_id uuid, p_hash bytea)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  UPDATE public.user_mfa_recovery AS r
     SET used_at = now()
   WHERE r.user_id = p_user_id
     AND r.code_hash = p_hash
     AND r.used_at IS NULL
     AND EXISTS (SELECT 1 FROM public.user_mfa m WHERE m.user_id = p_user_id AND m.enabled);
  RETURN FOUND;
END;
$$;

-- ---------------------------------------------------------------------------
-- auth_mfa_disable: removes the secret and every recovery code, clears users.mfa_enabled.
CREATE OR REPLACE FUNCTION auth_mfa_disable(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  DELETE FROM public.user_mfa_recovery r WHERE r.user_id = p_user_id;
  DELETE FROM public.user_mfa m WHERE m.user_id = p_user_id;
  UPDATE public.users AS u SET mfa_enabled = false, mfa_secret = NULL WHERE u.id = p_user_id;
END;
$$;

-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION auth_mfa_get(uuid)                  FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_mfa_begin(uuid, bytea)         FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_mfa_enable(uuid, bigint)       FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_mfa_consume_step(uuid, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_mfa_set_recovery(uuid, bytea[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_mfa_use_recovery(uuid, bytea)  FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_mfa_disable(uuid)              FROM PUBLIC;

GRANT EXECUTE ON FUNCTION auth_mfa_get(uuid)                  TO audit_app;
GRANT EXECUTE ON FUNCTION auth_mfa_begin(uuid, bytea)         TO audit_app;
GRANT EXECUTE ON FUNCTION auth_mfa_enable(uuid, bigint)       TO audit_app;
GRANT EXECUTE ON FUNCTION auth_mfa_consume_step(uuid, bigint) TO audit_app;
GRANT EXECUTE ON FUNCTION auth_mfa_set_recovery(uuid, bytea[]) TO audit_app;
GRANT EXECUTE ON FUNCTION auth_mfa_use_recovery(uuid, bytea)  TO audit_app;
GRANT EXECUTE ON FUNCTION auth_mfa_disable(uuid)              TO audit_app;

COMMIT;
