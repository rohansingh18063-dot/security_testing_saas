-- 0021_llm.sql
-- Phase 3a: LLM gateway.
--   1. org_ai_settings        per-org opt-in, policy tier, budgets, debug retention, BYOK reference (tenant table)
--   2. llm_policy_acceptances APPEND-ONLY record of who accepted the 'standard' vendor-retention terms, and when
--   3. llm_calls              APPEND-ONLY metering (NO prompt text, NO response text, hashes and counts only)
--   4. llm_call_debug         optional redacted prompt/response, only while the org turned debug retention on;
--                             every row has a hard expiry, deleted by llm_debug_purge()
-- Same RLS shape as 0003/0007/0016: ENABLE + FORCE, tenant_isolation USING + WITH CHECK on app.current_org_id,
-- least-privilege grants to audit_app, migrator_all for audit_migrator.
-- The legacy org_policies.llm_policy / monthly_ai_budget_cents (0007) are NOT changed; the gateway only honours
-- llm_policy = 'disabled' there as an extra "off" switch. org_ai_settings is the authority for everything else.
BEGIN;

-- ----------------------------------------------------------------------------------------- org_ai_settings
CREATE TABLE IF NOT EXISTS org_ai_settings (
  org_id                    uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  -- Org-level opt-in. Default false: nothing is sent to any model until an owner turns it on.
  ai_enabled                boolean NOT NULL DEFAULT false,
  policy_tier               text NOT NULL DEFAULT 'zdr_only'
                            CHECK (policy_tier IN ('zdr_only', 'standard', 'byok', 'self_hosted')),
  -- Budgets. NOT NULL on purpose: there is no "unlimited". Defaults are conservative; the operator ceiling lives in
  -- LLM_CONFIG_JSON and is enforced by the API on write.
  per_audit_tokens          bigint NOT NULL DEFAULT 200000     CHECK (per_audit_tokens   BETWEEN 1000 AND 50000000),
  monthly_tokens            bigint NOT NULL DEFAULT 5000000    CHECK (monthly_tokens     BETWEEN 1000 AND 5000000000),
  per_audit_cost_micros     bigint NOT NULL DEFAULT 5000000    CHECK (per_audit_cost_micros >= 0),
  monthly_cost_micros       bigint NOT NULL DEFAULT 100000000  CHECK (monthly_cost_micros   >= 0),
  -- Debug retention: while on, redacted prompt/response pairs are kept in llm_call_debug until expiry.
  debug_retention_enabled   boolean NOT NULL DEFAULT false,
  debug_retention_expires_at timestamptz,
  -- Reference to the customer's provider key in the secret manager ('ref:<name>'). Never a key value.
  byok_key_ref              text CHECK (byok_key_ref IS NULL OR byok_key_ref ~ '^ref:[a-z0-9][a-z0-9._/-]{2,100}$'),
  updated_by                uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at                timestamptz NOT NULL DEFAULT now(),
  -- Debug retention can never be open-ended.
  CONSTRAINT org_ai_settings_debug_expiry
    CHECK (NOT debug_retention_enabled OR debug_retention_expires_at IS NOT NULL),
  -- BYOK tier is meaningless without a key reference.
  CONSTRAINT org_ai_settings_byok_ref
    CHECK (policy_tier <> 'byok' OR byok_key_ref IS NOT NULL)
);

DROP TRIGGER IF EXISTS org_ai_settings_set_updated_at ON org_ai_settings;
CREATE TRIGGER org_ai_settings_set_updated_at BEFORE UPDATE ON org_ai_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------------------------ llm_policy_acceptances
-- One row per acceptance of the 'standard' tier terms. Never updated or deleted by the app.
-- 'standard' is only usable when the LATEST row's terms_version equals the version the API currently requires.
CREATE TABLE IF NOT EXISTS llm_policy_acceptances (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  accepted_by      uuid NOT NULL REFERENCES users (id),
  accepted_at      timestamptz NOT NULL DEFAULT now(),
  terms_version    text NOT NULL CHECK (length(terms_version) BETWEEN 1 AND 40),
  -- Snapshot of the vendor list and retention facts shown to the owner at acceptance time (no secrets).
  vendors_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(vendors_snapshot) = 'array')
);
CREATE INDEX IF NOT EXISTS llm_policy_acceptances_org_idx ON llm_policy_acceptances (org_id, accepted_at DESC);

-- ------------------------------------------------------------------------------------------ llm_calls
-- Metering for every gateway decision, including blocked ones. Append-only.
-- audit_id / finding_id are plain uuids WITHOUT foreign keys: the audit or finding may be deleted by retention and
-- this table must never be rewritten (no ON DELETE SET NULL). They are opaque ids here.
CREATE TABLE IF NOT EXISTS llm_calls (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  audit_id          uuid,
  finding_id        uuid,
  purpose           text NOT NULL CHECK (purpose IN ('triage', 'explain', 'correlate', 'narrative', 'module_assist', 'patch')),
  provider          text CHECK (provider IS NULL OR length(provider) BETWEEN 1 AND 64),
  model             text CHECK (model IS NULL OR length(model) BETWEEN 1 AND 200),
  policy_tier       text NOT NULL CHECK (policy_tier IN ('zdr_only', 'standard', 'byok', 'self_hosted')),
  outcome           text NOT NULL CHECK (outcome IN (
                      'ok', 'cache_hit', 'blocked_policy', 'blocked_redaction', 'blocked_budget',
                      'provider_error', 'output_rejected')),
  error_code        text CHECK (error_code IS NULL OR length(error_code) <= 64),
  input_tokens      integer NOT NULL DEFAULT 0 CHECK (input_tokens  >= 0),
  output_tokens     integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cost_micros       bigint  NOT NULL DEFAULT 0 CHECK (cost_micros   >= 0),
  cached            boolean NOT NULL DEFAULT false,
  redacted_count    integer NOT NULL DEFAULT 0 CHECK (redacted_count >= 0),
  redaction_blocked boolean NOT NULL DEFAULT false,
  -- Prompt-injection heuristics hits on the INPUT. Informational only: they never change any result.
  injection_flags   integer NOT NULL DEFAULT 0 CHECK (injection_flags >= 0),
  context_ref_count integer NOT NULL DEFAULT 0 CHECK (context_ref_count >= 0),
  -- sha256 hex of the REDACTED payload (system + messages). A hash, not the content.
  prompt_hash       text CHECK (prompt_hash IS NULL OR prompt_hash ~ '^[0-9a-f]{64}$'),
  latency_ms        integer CHECK (latency_ms IS NULL OR latency_ms >= 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  -- A successful or cached call must say which model answered; a cache hit costs nothing.
  CONSTRAINT llm_calls_model_when_answered
    CHECK (outcome NOT IN ('ok', 'cache_hit') OR (model IS NOT NULL AND provider IS NOT NULL)),
  CONSTRAINT llm_calls_cache_hit_free
    CHECK (outcome <> 'cache_hit' OR (cost_micros = 0 AND input_tokens = 0 AND output_tokens = 0 AND cached)),
  CONSTRAINT llm_calls_blocked_free
    CHECK (outcome NOT LIKE 'blocked\_%' OR (cost_micros = 0 AND input_tokens = 0 AND output_tokens = 0))
);
CREATE INDEX IF NOT EXISTS llm_calls_org_created_idx ON llm_calls (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS llm_calls_org_audit_idx   ON llm_calls (org_id, audit_id) WHERE audit_id IS NOT NULL;

-- ------------------------------------------------------------------------------------- llm_call_debug
-- Only written while org_ai_settings.debug_retention_enabled is on and not expired. Content is the REDACTED prompt and the
-- (output-redacted) reply. Hard expiry (max 7 days) enforced by CHECK; rows are removed by llm_debug_purge().
CREATE TABLE IF NOT EXISTS llm_call_debug (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  llm_call_id   uuid NOT NULL REFERENCES llm_calls (id) ON DELETE CASCADE,
  prompt_redacted   text NOT NULL CHECK (length(prompt_redacted)   <= 400000),
  response_redacted text NOT NULL CHECK (length(response_redacted) <= 200000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  CONSTRAINT llm_call_debug_expiry_window CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days')
);
CREATE INDEX IF NOT EXISTS llm_call_debug_expiry_idx ON llm_call_debug (expires_at);
CREATE INDEX IF NOT EXISTS llm_call_debug_org_idx    ON llm_call_debug (org_id, created_at DESC);

-- Same-org guard: a plain FK is checked as the table owner (RLS bypassed), so org A could point at org B's call.
-- This SECURITY INVOKER trigger runs under RLS: the parent call must be visible, i.e. belong to the same tenant.
CREATE OR REPLACE FUNCTION llm_call_debug_check_call() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM llm_calls c WHERE c.id = NEW.llm_call_id AND c.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'llm_call_id must reference a call of the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS llm_call_debug_call_check ON llm_call_debug;
CREATE TRIGGER llm_call_debug_call_check
  BEFORE INSERT ON llm_call_debug
  FOR EACH ROW EXECUTE FUNCTION llm_call_debug_check_call();

-- ------------------------------------------------------------------------------------ RLS + grants
-- org_ai_settings: owner changes go through UPDATE. No DELETE (turn it off instead).
ALTER TABLE org_ai_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_ai_settings FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON org_ai_settings FROM audit_app;
GRANT SELECT, INSERT, UPDATE ON org_ai_settings TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON org_ai_settings;
CREATE POLICY tenant_isolation ON org_ai_settings TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON org_ai_settings;
CREATE POLICY migrator_all ON org_ai_settings TO audit_migrator USING (true) WITH CHECK (true);

-- llm_policy_acceptances: append-only (SELECT + INSERT).
ALTER TABLE llm_policy_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE llm_policy_acceptances FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON llm_policy_acceptances FROM audit_app;
GRANT SELECT, INSERT ON llm_policy_acceptances TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON llm_policy_acceptances;
CREATE POLICY tenant_isolation ON llm_policy_acceptances TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON llm_policy_acceptances;
CREATE POLICY migrator_all ON llm_policy_acceptances TO audit_migrator USING (true) WITH CHECK (true);

-- llm_calls: append-only (SELECT + INSERT).
ALTER TABLE llm_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE llm_calls FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON llm_calls FROM audit_app;
GRANT SELECT, INSERT ON llm_calls TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON llm_calls;
CREATE POLICY tenant_isolation ON llm_calls TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON llm_calls;
CREATE POLICY migrator_all ON llm_calls TO audit_migrator USING (true) WITH CHECK (true);

-- llm_call_debug: SELECT + INSERT; DELETE only through llm_debug_purge() (SECURITY DEFINER), never directly.
ALTER TABLE llm_call_debug ENABLE ROW LEVEL SECURITY;
ALTER TABLE llm_call_debug FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON llm_call_debug FROM audit_app;
GRANT SELECT, INSERT ON llm_call_debug TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON llm_call_debug;
CREATE POLICY tenant_isolation ON llm_call_debug TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON llm_call_debug;
CREATE POLICY migrator_all ON llm_call_debug TO audit_migrator USING (true) WITH CHECK (true);

-- Removes expired debug rows for every org (runs as the owner; RLS has a migrator_all policy). Returns rows removed.
-- Also removes the rows of an org whose debug retention is switched off? No: switching off only stops NEW rows;
-- existing rows still expire on their own date (max 7 days). Call from any periodic job (e.g. the retention sweeper).
CREATE OR REPLACE FUNCTION llm_debug_purge()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_rows integer;
BEGIN
  DELETE FROM public.llm_call_debug WHERE expires_at <= now();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;
REVOKE ALL ON FUNCTION llm_debug_purge() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION llm_debug_purge() TO audit_app;

COMMIT;
