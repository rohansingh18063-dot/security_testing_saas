-- 0027_live_targets.sql
-- Phase 5a (live-scan safety layer, gate G5). Owner: 5a-live-guard. Uses migration number 0027 ONLY.
-- Nothing here scans anything: these tables hold the evidence that a live action is allowed
-- (verified ownership, org opt-in, recorded G5 acknowledgement, caps, kill switch) and an audit trail of it.
--
--   live_org_settings          per-org opt-in + ORG kill switch + optional cap overrides
--   live_gate_acks             append-only: recorded G5 acknowledgements (who, when, which text version)
--   live_targets               a host the org claims to own, with ownership-verification state
--   live_verification_attempts append-only: every ownership-check attempt and its fixed outcome code
--   live_run_leases            one row per AUTHORISED live run (queued/running); heartbeat + kill target
--   live_audit                 append-only: every live action (who, when, which target, allowed or refused)
--   live_global_kill           single-row GLOBAL kill switch (readable by all, writable only by a function)
--   live_kill_events           append-only history of kill switch flips (global rows have org_id NULL)
--
-- Same RLS shape as 0019: ENABLE + FORCE, USING + WITH CHECK on app.current_org_id, least-privilege grants,
-- audit_migrator gets migrator_all. Requires 0002 (organizations), 0006 (projects).
BEGIN;

-- ------------------------------------------------------------ live_org_settings
CREATE TABLE IF NOT EXISTS live_org_settings (
  org_id            uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  -- Explicit opt-in by an owner. Default false: a new org can never live-scan.
  live_opt_in       boolean NOT NULL DEFAULT false,
  opt_in_by         uuid,
  opt_in_at         timestamptz,
  -- ORG kill switch. Durable (a row, not memory): survives restarts and applies to every worker.
  kill_active       boolean NOT NULL DEFAULT false,
  kill_reason       text CHECK (kill_reason IS NULL OR char_length(kill_reason) <= 500),
  kill_changed_by   uuid,
  kill_changed_at   timestamptz,
  -- Optional per-org cap overrides ({maxRps, maxConcurrentUsers, maxDurationSeconds, maxTotalRequests, ...}).
  -- The API ALWAYS takes min(override, platform hard cap), so a bad value here can never raise a limit.
  caps_override     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(caps_override) = 'object'),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT live_opt_in_has_actor CHECK (NOT live_opt_in OR (opt_in_by IS NOT NULL AND opt_in_at IS NOT NULL))
);

-- ---------------------------------------------------------------- live_gate_acks
CREATE TABLE IF NOT EXISTS live_gate_acks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- Version of the acknowledgement text (shared constant G5_ACK_VERSION). Bumping the version in code
  -- invalidates older acks: the guard requires an ack for the CURRENT version.
  ack_version   text NOT NULL CHECK (char_length(ack_version) BETWEEN 1 AND 40),
  -- sha256 hex of the exact text the person agreed to, so we can prove what was shown.
  text_sha256   text NOT NULL CHECK (text_sha256 ~ '^[0-9a-f]{64}$'),
  acked_by      uuid NOT NULL,
  acked_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_gate_acks_org_idx ON live_gate_acks (org_id, ack_version, acked_at DESC);

-- ------------------------------------------------------------------ live_targets
CREATE TABLE IF NOT EXISTS live_targets (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id            uuid REFERENCES projects (id) ON DELETE SET NULL,
  scheme                text NOT NULL CHECK (scheme IN ('https', 'http')),
  -- Lowercased ASCII (punycode) host WITHOUT port, userinfo, path or trailing dot. IP literals are never
  -- accepted as targets (ownership by DNS/file needs a name); the API also rejects them before insert.
  host                  text NOT NULL CHECK (
                          char_length(host) BETWEEN 4 AND 253
                          AND host ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  port                  integer NOT NULL CHECK (port BETWEEN 1 AND 65535),
  status                text NOT NULL DEFAULT 'pending_verification'
                          CHECK (status IN ('pending_verification', 'verified', 'expired', 'revoked', 'blocked')),
  -- Challenge token the owner must publish. NOT a credential: it only proves control of the host when seen
  -- at the host. 43 chars = 32 random bytes base64url.
  verification_token    text NOT NULL CHECK (verification_token ~ '^[A-Za-z0-9_-]{43}$'),
  verified_method       text CHECK (verified_method IS NULL OR verified_method IN ('dns_txt', 'well_known_file')),
  verified_at           timestamptz,
  -- Re-verify TTL: after this instant the target is treated as NOT verified (evaluated at read time too).
  verification_expires_at timestamptz,
  last_attempt_at       timestamptz,
  blocked_reason        text CHECK (blocked_reason IS NULL OR char_length(blocked_reason) <= 200),
  -- Per-target cap overrides, min()-ed with org override and platform hard caps by the API.
  caps_override         jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(caps_override) = 'object'),
  created_by            uuid NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT live_targets_verified_shape CHECK (
    status <> 'verified' OR (verified_at IS NOT NULL AND verified_method IS NOT NULL
                             AND verification_expires_at IS NOT NULL))
);
-- One live (non-revoked) claim per origin per org.
CREATE UNIQUE INDEX IF NOT EXISTS live_targets_origin_uq
  ON live_targets (org_id, scheme, host, port) WHERE status <> 'revoked';
CREATE INDEX IF NOT EXISTS live_targets_org_idx ON live_targets (org_id, created_at DESC);

CREATE OR REPLACE FUNCTION live_targets_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.project_id IS NOT NULL AND NOT EXISTS
     (SELECT 1 FROM projects p WHERE p.id = NEW.project_id AND p.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'project_id must reference a project of the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS live_targets_parent_check ON live_targets;
CREATE TRIGGER live_targets_parent_check
  BEFORE INSERT ON live_targets FOR EACH ROW EXECUTE FUNCTION live_targets_check_parent();

-- Host, port, scheme and token are immutable: changing what is being scanned means a NEW target (and a new
-- verification). Column-level GRANT below already limits writable columns; this trigger is the second line.
CREATE OR REPLACE FUNCTION live_targets_guard_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.org_id <> OLD.org_id OR NEW.scheme <> OLD.scheme OR NEW.host <> OLD.host
     OR NEW.port <> OLD.port OR NEW.verification_token <> OLD.verification_token THEN
    RAISE EXCEPTION 'live_targets identity columns are immutable' USING ERRCODE = '23514';
  END IF;
  -- A revoked target stays revoked (create a new one instead).
  IF OLD.status = 'revoked' AND NEW.status <> 'revoked' THEN
    RAISE EXCEPTION 'a revoked live target cannot be reactivated' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS live_targets_guard ON live_targets;
CREATE TRIGGER live_targets_guard
  BEFORE UPDATE ON live_targets FOR EACH ROW EXECUTE FUNCTION live_targets_guard_update();

-- ------------------------------------------------- live_verification_attempts
CREATE TABLE IF NOT EXISTS live_verification_attempts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  target_id     uuid NOT NULL REFERENCES live_targets (id) ON DELETE CASCADE,
  method        text NOT NULL CHECK (method IN ('dns_txt', 'well_known_file')),
  -- Fixed codes only. Remote DNS/HTTP content is NEVER stored (it is attacker-controlled text).
  outcome       text NOT NULL CHECK (outcome IN
                  ('verified', 'not_found', 'token_mismatch', 'blocked_address', 'redirect_refused',
                   'timeout', 'error', 'rate_limited')),
  -- Addresses the host resolved to at check time (evidence for the rebinding defence).
  resolved_ips  text[] NOT NULL DEFAULT '{}' CHECK (cardinality(resolved_ips) <= 16),
  actor_user_id uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_verification_attempts_target_idx
  ON live_verification_attempts (org_id, target_id, created_at DESC);

-- --------------------------------------------------------------- live_run_leases
-- A lease is the permission slip for ONE live run. It is created by the guard, carries the pinned IP and the
-- caps the worker must obey, and is the unit the kill switch revokes. Workers must heartbeat; a lease whose
-- heartbeat is late is treated as dead (fail closed).
CREATE TABLE IF NOT EXISTS live_run_leases (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  target_id          uuid NOT NULL REFERENCES live_targets (id) ON DELETE CASCADE,
  audit_id           uuid,
  -- What kind of traffic: read-only page load (lighthouse), request load (k6), or ZAP baseline (passive).
  run_kind           text NOT NULL CHECK (run_kind IN ('lighthouse', 'load', 'zap_baseline')),
  status             text NOT NULL DEFAULT 'authorized'
                       CHECK (status IN ('authorized', 'running', 'finished', 'killed', 'expired', 'failed')),
  -- Snapshot of the effective caps at authorisation time (jsonb of LiveCaps) and the IP the worker must connect to.
  caps               jsonb NOT NULL CHECK (jsonb_typeof(caps) = 'object'),
  pinned_ip          inet NOT NULL,
  requests_made      bigint NOT NULL DEFAULT 0 CHECK (requests_made >= 0),
  stop_reason        text CHECK (stop_reason IS NULL OR stop_reason IN
                       ('completed', 'kill_switch_global', 'kill_switch_org', 'target_revoked',
                        'verification_expired', 'cap_exceeded', 'duration_exceeded', 'heartbeat_lost',
                        'worker_error', 'flag_disabled', 'opt_in_withdrawn')),
  authorized_at      timestamptz NOT NULL DEFAULT now(),
  started_at         timestamptz,
  last_heartbeat_at  timestamptz,
  -- Hard stop: authorised_at + max duration + grace. Past this instant the lease is dead whatever the worker says.
  lease_expires_at   timestamptz NOT NULL,
  ended_at           timestamptz,
  requested_by       uuid
);
CREATE INDEX IF NOT EXISTS live_run_leases_org_active_idx
  ON live_run_leases (org_id, status) WHERE status IN ('authorized', 'running');
CREATE INDEX IF NOT EXISTS live_run_leases_target_idx ON live_run_leases (org_id, target_id, authorized_at DESC);

CREATE OR REPLACE FUNCTION live_run_leases_check_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM live_targets t WHERE t.id = NEW.target_id AND t.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'target_id must reference a live target of the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS live_run_leases_parent_check ON live_run_leases;
CREATE TRIGGER live_run_leases_parent_check
  BEFORE INSERT ON live_run_leases FOR EACH ROW EXECUTE FUNCTION live_run_leases_check_parent();

-- Terminal states are final: a killed lease can never be flipped back to running.
CREATE OR REPLACE FUNCTION live_run_leases_guard_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('finished', 'killed', 'expired', 'failed') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'live_run_leases terminal status is final' USING ERRCODE = '23514';
  END IF;
  IF NEW.requests_made < OLD.requests_made THEN
    RAISE EXCEPTION 'requests_made cannot decrease' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS live_run_leases_guard ON live_run_leases;
CREATE TRIGGER live_run_leases_guard
  BEFORE UPDATE ON live_run_leases FOR EACH ROW EXECUTE FUNCTION live_run_leases_guard_update();

-- -------------------------------------------------------------------- live_audit
CREATE TABLE IF NOT EXISTS live_audit (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  actor_type     text NOT NULL CHECK (actor_type IN ('user', 'worker', 'system')),
  actor_user_id  uuid,
  action         text NOT NULL CHECK (action IN
                   ('target_created', 'target_revoked', 'verification_started', 'verification_attempt',
                    'verification_succeeded', 'caps_changed', 'opt_in_enabled', 'opt_in_disabled',
                    'g5_acknowledged', 'run_authorized', 'run_refused', 'run_started', 'run_heartbeat_stop',
                    'run_finished', 'kill_switch_on', 'kill_switch_off', 'lease_killed')),
  target_id      uuid,
  lease_id       uuid,
  -- Host snapshot so the trail stays readable if the target row is later revoked/removed.
  host           text CHECK (host IS NULL OR char_length(host) <= 253),
  outcome        text NOT NULL CHECK (outcome IN ('allowed', 'refused', 'info')),
  -- Fixed machine code (LiveRefusalReason) or null. Never remote content, never a token.
  reason_code    text CHECK (reason_code IS NULL OR char_length(reason_code) <= 60),
  metadata       jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_audit_org_created_idx ON live_audit (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS live_audit_target_idx ON live_audit (org_id, target_id, created_at DESC);

-- ------------------------------------------------------- global kill + events
-- Single row (id is forced to true). Not tenant data, so audit_app may SELECT it for every org; it can only be
-- CHANGED through live_set_global_kill() below, which the API exposes solely to a platform operator token.
CREATE TABLE IF NOT EXISTS live_global_kill (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  active      boolean NOT NULL DEFAULT false,
  reason      text CHECK (reason IS NULL OR char_length(reason) <= 500),
  changed_by  text CHECK (changed_by IS NULL OR char_length(changed_by) <= 120),
  changed_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO live_global_kill (id, active) VALUES (true, false) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS live_kill_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL = global switch. Tenant sessions can only see/insert rows for their own org.
  org_id      uuid REFERENCES organizations (id) ON DELETE CASCADE,
  active      boolean NOT NULL,
  reason      text CHECK (reason IS NULL OR char_length(reason) <= 500),
  changed_by  text CHECK (changed_by IS NULL OR char_length(changed_by) <= 120),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_kill_events_org_idx ON live_kill_events (org_id, created_at DESC);

-- Flip the global switch and log it, atomically. Runs as audit_migrator (owner; migrator_all policies allow it).
-- Fixed search_path, schema-qualified names, EXECUTE revoked from PUBLIC (same hardening as 0004).
CREATE OR REPLACE FUNCTION live_set_global_kill(p_active boolean, p_reason text, p_actor text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.live_global_kill
     SET active = p_active, reason = left(p_reason, 500), changed_by = left(p_actor, 120), changed_at = now()
   WHERE id = true;
  INSERT INTO public.live_kill_events (org_id, active, reason, changed_by)
  VALUES (NULL, p_active, left(p_reason, 500), left(p_actor, 120));
END
$$;
REVOKE ALL ON FUNCTION live_set_global_kill(boolean, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION live_set_global_kill(boolean, text, text) TO audit_app;

-- Kill every non-terminal lease of an org (or of ALL orgs when p_org_id is NULL) in one statement, so "instant
-- stop" does not depend on a loop in application code. SECURITY DEFINER because the global case crosses tenants.
-- Returns the number of leases killed. Workers see the kill on their next heartbeat (<= LIVE_HEARTBEAT_SECONDS).
CREATE OR REPLACE FUNCTION live_kill_leases(p_org_id uuid, p_reason text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_n integer;
BEGIN
  IF p_reason NOT IN ('kill_switch_global', 'kill_switch_org') THEN
    RAISE EXCEPTION 'invalid stop reason' USING ERRCODE = '22023';
  END IF;
  UPDATE public.live_run_leases
     SET status = 'killed', stop_reason = p_reason, ended_at = now()
   WHERE status IN ('authorized', 'running')
     AND (p_org_id IS NULL OR org_id = p_org_id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;
REVOKE ALL ON FUNCTION live_kill_leases(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION live_kill_leases(uuid, text) TO audit_app;

-- ------------------------------------------------------------- RLS + grants
-- live_org_settings: read, create, and update only the mutable columns. No DELETE.
ALTER TABLE live_org_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_org_settings FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON live_org_settings FROM audit_app;
GRANT SELECT, INSERT ON live_org_settings TO audit_app;
GRANT UPDATE (live_opt_in, opt_in_by, opt_in_at, kill_active, kill_reason, kill_changed_by, kill_changed_at,
              caps_override, updated_at) ON live_org_settings TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON live_org_settings;
CREATE POLICY tenant_isolation ON live_org_settings TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON live_org_settings;
CREATE POLICY migrator_all ON live_org_settings TO audit_migrator USING (true) WITH CHECK (true);

-- live_gate_acks (append-only)
ALTER TABLE live_gate_acks ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_gate_acks FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON live_gate_acks FROM audit_app;
GRANT SELECT, INSERT ON live_gate_acks TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON live_gate_acks;
CREATE POLICY tenant_isolation ON live_gate_acks TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON live_gate_acks;
CREATE POLICY migrator_all ON live_gate_acks TO audit_migrator USING (true) WITH CHECK (true);

-- live_targets: no DELETE (revoke = status change). Mutable columns only.
ALTER TABLE live_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_targets FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON live_targets FROM audit_app;
GRANT SELECT, INSERT ON live_targets TO audit_app;
GRANT UPDATE (status, verified_method, verified_at, verification_expires_at, last_attempt_at, blocked_reason,
              caps_override, project_id, updated_at) ON live_targets TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON live_targets;
CREATE POLICY tenant_isolation ON live_targets TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON live_targets;
CREATE POLICY migrator_all ON live_targets TO audit_migrator USING (true) WITH CHECK (true);

-- live_verification_attempts (append-only)
ALTER TABLE live_verification_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_verification_attempts FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON live_verification_attempts FROM audit_app;
GRANT SELECT, INSERT ON live_verification_attempts TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON live_verification_attempts;
CREATE POLICY tenant_isolation ON live_verification_attempts TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON live_verification_attempts;
CREATE POLICY migrator_all ON live_verification_attempts TO audit_migrator USING (true) WITH CHECK (true);

-- live_run_leases: lifecycle columns only; identity, caps and pinned_ip are fixed at insert.
ALTER TABLE live_run_leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_run_leases FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON live_run_leases FROM audit_app;
GRANT SELECT, INSERT ON live_run_leases TO audit_app;
GRANT UPDATE (status, requests_made, stop_reason, started_at, last_heartbeat_at, ended_at)
  ON live_run_leases TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON live_run_leases;
CREATE POLICY tenant_isolation ON live_run_leases TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON live_run_leases;
CREATE POLICY migrator_all ON live_run_leases TO audit_migrator USING (true) WITH CHECK (true);

-- live_audit (append-only)
ALTER TABLE live_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_audit FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON live_audit FROM audit_app;
GRANT SELECT, INSERT ON live_audit TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON live_audit;
CREATE POLICY tenant_isolation ON live_audit TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON live_audit;
CREATE POLICY migrator_all ON live_audit TO audit_migrator USING (true) WITH CHECK (true);

-- live_global_kill: SELECT for every session (it is a platform flag, not tenant data); NO write grant at all.
ALTER TABLE live_global_kill ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_global_kill FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON live_global_kill FROM audit_app;
GRANT SELECT ON live_global_kill TO audit_app;
DROP POLICY IF EXISTS global_read ON live_global_kill;
CREATE POLICY global_read ON live_global_kill FOR SELECT TO audit_app USING (true);
DROP POLICY IF EXISTS migrator_all ON live_global_kill;
CREATE POLICY migrator_all ON live_global_kill TO audit_migrator USING (true) WITH CHECK (true);

-- live_kill_events (append-only). A tenant sees and writes only ITS rows (org_id = current org); global rows
-- (org_id NULL) are written by live_set_global_kill() and are invisible to tenant sessions.
ALTER TABLE live_kill_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_kill_events FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON live_kill_events FROM audit_app;
GRANT SELECT, INSERT ON live_kill_events TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON live_kill_events;
CREATE POLICY tenant_isolation ON live_kill_events TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON live_kill_events;
CREATE POLICY migrator_all ON live_kill_events TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
