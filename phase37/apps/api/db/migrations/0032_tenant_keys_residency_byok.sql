-- 0032_tenant_keys_residency_byok.sql
-- Phase 7b: per-tenant envelope keys, BYOK LLM key storage, self-hosted LLM endpoints, data residency.
--   tenant_data_keys   : one row per (org, DEK version). The DEK is stored ONLY wrapped by the KEK (never plaintext).
--                        Crypto-shredding = NULL the wrapped bytes (terminal state; enforced by trigger + CHECK).
--   tenant_key_events  : append-only trail of key lifecycle events (no key material, no secret values).
--   tenant_secrets     : AES-256-GCM envelopes of customer-supplied LLM keys (BYOK). Never selected into API responses.
--   org_llm_endpoints  : self-hosted LLM endpoint config per org (URL + model; the SSRF check is in the API and repeated on use).
--   org_residency      : the org's data region; immutable once locked (first data stored).
-- Same RLS shape as 0019/0021: ENABLE + FORCE, tenant_isolation USING + WITH CHECK on app.current_org_id,
-- migrator_all for audit_migrator, least-privilege grants to audit_app. Requires 0002 (organizations) and 0003 roles.
-- Wrapped DEKs are not secret by themselves (useless without the KEK) but are still treated as sensitive: the API never
-- returns them and no list endpoint selects them.
BEGIN;

-- ---------------------------------------------------------------------------------------------- tenant_data_keys
CREATE TABLE IF NOT EXISTS tenant_data_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  version      integer NOT NULL CHECK (version >= 1),
  -- active: encrypts new data and decrypts old. decrypt_only: kept to read older ciphertext. shredded: destroyed.
  status       text NOT NULL CHECK (status IN ('active', 'decrypt_only', 'shredded')),
  algorithm    text NOT NULL DEFAULT 'AES-256-GCM' CHECK (algorithm = 'AES-256-GCM'),
  -- Which KEK wrapped this DEK. kek_id names the provider key ('local-dev' or a KMS key id); kek_version its version.
  kek_id       text NOT NULL CHECK (char_length(kek_id) BETWEEN 1 AND 300),
  kek_version  text NOT NULL CHECK (char_length(kek_version) BETWEEN 1 AND 100),
  -- Opaque provider output (local adapter: 12-byte nonce || ciphertext || 16-byte tag). NULL only when shredded.
  wrapped_dek  bytea,
  created_at   timestamptz NOT NULL DEFAULT now(),
  rewrapped_at timestamptz,
  shredded_at  timestamptz,
  CONSTRAINT tenant_data_keys_org_version_uq UNIQUE (org_id, version),
  CONSTRAINT tenant_data_keys_shred_shape CHECK (
    (status = 'shredded' AND wrapped_dek IS NULL AND shredded_at IS NOT NULL)
    OR
    (status <> 'shredded' AND wrapped_dek IS NOT NULL AND shredded_at IS NULL)
  )
);
-- At most one active DEK per org (a concurrent rotation loses the race instead of creating two writers).
CREATE UNIQUE INDEX IF NOT EXISTS tenant_data_keys_one_active_uq
  ON tenant_data_keys (org_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS tenant_data_keys_kek_idx ON tenant_data_keys (kek_id, kek_version) WHERE status <> 'shredded';

-- INSERT guard: a shredded tenant never gets a new key (otherwise a late write would silently resurrect encryption
-- for a tenant that was deleted). Also the first version must be 1 and later versions strictly increase.
CREATE OR REPLACE FUNCTION tenant_data_keys_check_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  max_version integer;
BEGIN
  IF NEW.status = 'shredded' THEN
    RAISE EXCEPTION 'a key cannot be inserted already shredded' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM tenant_data_keys k WHERE k.org_id = NEW.org_id AND k.status = 'shredded') THEN
    RAISE EXCEPTION 'tenant keys are shredded; no new key can be created' USING ERRCODE = '23514';
  END IF;
  SELECT coalesce(max(k.version), 0) INTO max_version FROM tenant_data_keys k WHERE k.org_id = NEW.org_id;
  IF NEW.version <> max_version + 1 THEN
    RAISE EXCEPTION 'key version must be the next number' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS tenant_data_keys_insert_check ON tenant_data_keys;
CREATE TRIGGER tenant_data_keys_insert_check
  BEFORE INSERT ON tenant_data_keys
  FOR EACH ROW EXECUTE FUNCTION tenant_data_keys_check_insert();

-- UPDATE guard. Allowed changes only:
--   active -> decrypt_only            (rotation)
--   active|decrypt_only -> shredded   (crypto-shredding; wrapped_dek must become NULL, enforced by the CHECK)
--   re-wrap: kek_id/kek_version/wrapped_dek change together on a non-shredded row (KEK rotation, no data re-encryption)
-- Shredded is terminal: nothing about a shredded row may change, so a destroyed key cannot be restored by the app role.
CREATE OR REPLACE FUNCTION tenant_data_keys_check_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.version <> OLD.version
     OR NEW.created_at <> OLD.created_at OR NEW.algorithm <> OLD.algorithm THEN
    RAISE EXCEPTION 'identity columns of a tenant key are immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'shredded' THEN
    RAISE EXCEPTION 'a shredded tenant key cannot be changed' USING ERRCODE = '23514';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'active' AND NEW.status IN ('decrypt_only', 'shredded'))
    OR (OLD.status = 'decrypt_only' AND NEW.status = 'shredded')
  ) THEN
    RAISE EXCEPTION 'invalid key status change' USING ERRCODE = '23514';
  END IF;
  IF NEW.status <> 'shredded'
     AND (NEW.wrapped_dek IS DISTINCT FROM OLD.wrapped_dek
          OR NEW.kek_id <> OLD.kek_id OR NEW.kek_version <> OLD.kek_version) THEN
    -- A re-wrap changes all three together and stamps rewrapped_at.
    IF NEW.rewrapped_at IS NOT DISTINCT FROM OLD.rewrapped_at THEN
      RAISE EXCEPTION 're-wrapping must set rewrapped_at' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS tenant_data_keys_update_check ON tenant_data_keys;
CREATE TRIGGER tenant_data_keys_update_check
  BEFORE UPDATE ON tenant_data_keys
  FOR EACH ROW EXECUTE FUNCTION tenant_data_keys_check_update();

-- ---------------------------------------------------------------------------------------------- tenant_key_events
-- Append-only. org_id has NO foreign key on purpose: the record that a tenant was shredded must outlive the org row.
CREATE TABLE IF NOT EXISTS tenant_key_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL,
  event_type  text NOT NULL CHECK (event_type IN ('dek_created', 'dek_rotated', 'kek_rewrapped', 'tenant_shredded')),
  dek_version integer,
  -- users.id or the nil UUID for system jobs. No FK (users is global and unreachable by audit_app).
  actor_id    uuid NOT NULL,
  -- Short fixed-vocabulary facts only (versions, counts, provider kind). Never key bytes, never a secret.
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (octet_length(detail::text) <= 2000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tenant_key_events_org_idx ON tenant_key_events (org_id, created_at DESC);

-- ---------------------------------------------------------------------------------------------- tenant_secrets
-- Customer-supplied secrets (BYOK LLM keys). envelope format is 'ek1.<dekVersion>.<nonce>.<ciphertext>.<tag>' (base64url);
-- the AAD binds org id + purpose + dek version + this row's id, so a copied envelope fails to decrypt anywhere else.
CREATE TABLE IF NOT EXISTS tenant_secrets (
  id          uuid PRIMARY KEY,                       -- generated by the app BEFORE encryption (it is part of the AAD)
  org_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  ref         text NOT NULL CHECK (ref ~ '^ref:[a-z0-9][a-z0-9._/-]{2,100}$'),
  purpose     text NOT NULL CHECK (purpose IN ('byok_llm_key', 'llm_endpoint_key')),
  provider    text NOT NULL CHECK (provider IN ('anthropic', 'openai_compatible')),
  status      text NOT NULL CHECK (status IN ('active', 'revoked')),
  envelope    text,
  dek_version integer,
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  rotated_at  timestamptz,
  revoked_at  timestamptz,
  CONSTRAINT tenant_secrets_org_ref_uq UNIQUE (org_id, ref),
  -- A revoked secret keeps no ciphertext at all.
  CONSTRAINT tenant_secrets_shape CHECK (
    (status = 'active'  AND envelope IS NOT NULL AND dek_version IS NOT NULL AND revoked_at IS NULL)
    OR
    (status = 'revoked' AND envelope IS NULL AND dek_version IS NULL AND revoked_at IS NOT NULL)
  ),
  CONSTRAINT tenant_secrets_envelope_len CHECK (envelope IS NULL OR char_length(envelope) <= 4096)
);

-- ---------------------------------------------------------------------------------------------- org_llm_endpoints
CREATE TABLE IF NOT EXISTS org_llm_endpoints (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  name           text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9._-]{1,62}$'),
  base_url       text NOT NULL CHECK (char_length(base_url) BETWEEN 8 AND 300),
  model          text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 200),
  api_key_ref    text CHECK (api_key_ref IS NULL OR api_key_ref ~ '^ref:[a-z0-9][a-z0-9._/-]{2,100}$'),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  -- How the address passed the SSRF rules when it was saved. The rules run again before every use.
  network_policy text NOT NULL CHECK (network_policy IN ('public', 'operator_allowlisted')),
  validated_at   timestamptz NOT NULL DEFAULT now(),
  created_by     uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT org_llm_endpoints_org_name_uq UNIQUE (org_id, name)
);

-- ---------------------------------------------------------------------------------------------- org_residency
CREATE TABLE IF NOT EXISTS org_residency (
  org_id     uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  region     text NOT NULL CHECK (region ~ '^[a-z]{2,4}(-[a-z0-9]{2,12}){0,2}$'),
  -- Set when the first customer data is stored (or the owner confirms). After that the region cannot change here:
  -- moving data between regions is a controlled migration run by operators with the migrator role.
  locked_at  timestamptz,
  set_by     uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION org_residency_check_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.org_id <> OLD.org_id THEN
    RAISE EXCEPTION 'org_id is immutable' USING ERRCODE = '23514';
  END IF;
  -- locked_at may be set once and never cleared or moved.
  IF OLD.locked_at IS NOT NULL AND (NEW.locked_at IS DISTINCT FROM OLD.locked_at OR NEW.region <> OLD.region) THEN
    RAISE EXCEPTION 'the data region is locked' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS org_residency_update_check ON org_residency;
CREATE TRIGGER org_residency_update_check
  BEFORE UPDATE ON org_residency
  FOR EACH ROW EXECUTE FUNCTION org_residency_check_update();

-- ---------------------------------------------------------------------------------------------- RLS + grants
-- tenant_data_keys: no DELETE (shredding is an UPDATE to a terminal state; the row proves it happened).
ALTER TABLE tenant_data_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_data_keys FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON tenant_data_keys FROM audit_app;
GRANT SELECT, INSERT, UPDATE ON tenant_data_keys TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON tenant_data_keys;
CREATE POLICY tenant_isolation ON tenant_data_keys TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON tenant_data_keys;
CREATE POLICY migrator_all ON tenant_data_keys TO audit_migrator USING (true) WITH CHECK (true);

-- tenant_key_events: append-only (SELECT + INSERT).
ALTER TABLE tenant_key_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_key_events FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON tenant_key_events FROM audit_app;
GRANT SELECT, INSERT ON tenant_key_events TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON tenant_key_events;
CREATE POLICY tenant_isolation ON tenant_key_events TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON tenant_key_events;
CREATE POLICY migrator_all ON tenant_key_events TO audit_migrator USING (true) WITH CHECK (true);

-- tenant_secrets: replace = UPDATE, revoke = UPDATE (clears the envelope), shred deletes rows. DELETE is granted for
-- crypto-shredding only; the API has no route that deletes a single secret.
ALTER TABLE tenant_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_secrets FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON tenant_secrets FROM audit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_secrets TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON tenant_secrets;
CREATE POLICY tenant_isolation ON tenant_secrets TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON tenant_secrets;
CREATE POLICY migrator_all ON tenant_secrets TO audit_migrator USING (true) WITH CHECK (true);

-- org_llm_endpoints: disable instead of delete (usage history references names).
ALTER TABLE org_llm_endpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_llm_endpoints FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON org_llm_endpoints FROM audit_app;
GRANT SELECT, INSERT, UPDATE ON org_llm_endpoints TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON org_llm_endpoints;
CREATE POLICY tenant_isolation ON org_llm_endpoints TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON org_llm_endpoints;
CREATE POLICY migrator_all ON org_llm_endpoints TO audit_migrator USING (true) WITH CHECK (true);

-- org_residency: no DELETE.
ALTER TABLE org_residency ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_residency FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON org_residency FROM audit_app;
GRANT SELECT, INSERT, UPDATE ON org_residency TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON org_residency;
CREATE POLICY tenant_isolation ON org_residency TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON org_residency;
CREATE POLICY migrator_all ON org_residency TO audit_migrator USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------------------------- rotation job discovery
-- The rotation job has no tenant context and must find WHICH orgs need work. Like the auth_* functions this is a
-- SECURITY DEFINER function (runs as audit_migrator, whose migrator_all policy sees every row). It returns org ids only
-- (no key bytes). Bound parameters; fixed search_path; EXECUTE only for audit_app.
CREATE OR REPLACE FUNCTION crypto_keys_orgs_needing_rewrap(p_kek_id text, p_kek_version text, p_limit integer)
RETURNS TABLE (org_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT k.org_id
    FROM tenant_data_keys k
   WHERE k.status <> 'shredded'
     AND (k.kek_id <> p_kek_id OR k.kek_version <> p_kek_version)
   LIMIT least(greatest(p_limit, 1), 500)
$$;

CREATE OR REPLACE FUNCTION crypto_keys_orgs_dek_due(p_max_age_days integer, p_limit integer)
RETURNS TABLE (org_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT k.org_id
    FROM tenant_data_keys k
   WHERE k.status = 'active'
     AND k.created_at < now() - make_interval(days => greatest(p_max_age_days, 1))
   LIMIT least(greatest(p_limit, 1), 500)
$$;

REVOKE ALL ON FUNCTION crypto_keys_orgs_needing_rewrap(text, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION crypto_keys_orgs_dek_due(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crypto_keys_orgs_needing_rewrap(text, text, integer) TO audit_app;
GRANT EXECUTE ON FUNCTION crypto_keys_orgs_dek_due(integer, integer) TO audit_app;

COMMIT;
