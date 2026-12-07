-- 0033_billing_notifications_monitoring.sql
-- Phase 7, workstream 7c (owner of migration number 0033 only).
--   Billing      : plans (global catalog), org_subscriptions, usage_events (append-only), usage_rollups,
--                  invoices (read-only mirror of the payment provider), billing_webhook_events (dedupe).
--   Notifications: notification_destinations (webhook / email), notification_events (outbox, append-only),
--                  notification_deliveries (delivery log; only delivery-state columns are updatable).
--   Monitoring   : monitoring_schedules, monitoring_runs.
-- Same RLS shape as 0019: ENABLE + FORCE, USING + WITH CHECK on app.current_org_id, least-privilege grants.
-- Requires 0002 (organizations, users, audit_log), 0006 (projects, snapshots), audits table.
-- Not run yet (BUILD ONLY): TODO(verify on first apply) that audits(id, org_id) and projects(id, org_id) exist as
-- referenced below, and that the audit_app / audit_migrator roles exist as in 0019.
BEGIN;

-- ======================================================================== billing
-- plans: global reference data (no org_id). audit_app may only read it. Prices are an OWNER DECISION
-- (docs/OWNER-DECISIONS.md): only the free tier is seeded; paid plans are inserted by the owner by migration.
CREATE TABLE IF NOT EXISTS plans (
  id                          text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9_]{1,30}$'),
  name                        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  -- All money is integer minor units (USD cents). LLM cost is integer micro-dollars (1e-6 USD).
  base_cents                  integer NOT NULL CHECK (base_cents >= 0),
  included_audit_runs         integer NOT NULL CHECK (included_audit_runs >= 0),
  overage_cents_per_run       integer NOT NULL CHECK (overage_cents_per_run >= 0),
  -- LLM cost beyond the included amount is billed at cost plus llm_markup_bps (basis points).
  included_llm_cost_micros   bigint  NOT NULL DEFAULT 0 CHECK (included_llm_cost_micros >= 0),
  llm_markup_bps              integer NOT NULL DEFAULT 0 CHECK (llm_markup_bps BETWEEN 0 AND 100000),
  -- true = runs beyond the included amount are refused; false = billed at overage_cents_per_run.
  hard_cap_audit_runs         boolean NOT NULL DEFAULT true,
  -- Continuous monitoring limits (used by the monitoring module even when billing is disabled).
  max_monitoring_schedules    integer NOT NULL CHECK (max_monitoring_schedules >= 0),
  monitoring_min_interval_min integer NOT NULL CHECK (monitoring_min_interval_min >= 15),
  monitoring_runs_per_month   integer NOT NULL CHECK (monitoring_runs_per_month >= 0),
  provider_price_id           text CHECK (provider_price_id IS NULL OR char_length(provider_price_id) <= 200),
  active                      boolean NOT NULL DEFAULT true,
  created_at                  timestamptz NOT NULL DEFAULT now()
);

-- TODO(owner decision): these free-tier numbers are conservative defaults, not agreed pricing.
INSERT INTO plans (id, name, base_cents, included_audit_runs, overage_cents_per_run,
                   max_monitoring_schedules, monitoring_min_interval_min, monitoring_runs_per_month)
VALUES ('free', 'Free', 0, 20, 0, 1, 1440, 31)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS org_subscriptions (
  org_id               uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  plan_id              text NOT NULL REFERENCES plans (id) DEFAULT 'free',
  status               text NOT NULL DEFAULT 'free'
                         CHECK (status IN ('free', 'active', 'past_due', 'canceled')),
  -- Opaque provider ids (e.g. Stripe cus_/sub_). Not secrets, but never shown beyond the owner's billing page.
  provider             text CHECK (provider IS NULL OR provider IN ('stripe')),
  provider_customer_id text CHECK (provider_customer_id IS NULL OR char_length(provider_customer_id) <= 200),
  provider_subscription_id text CHECK (provider_subscription_id IS NULL OR char_length(provider_subscription_id) <= 200),
  current_period_start timestamptz,
  current_period_end   timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS org_subscriptions_customer_uidx
  ON org_subscriptions (provider, provider_customer_id) WHERE provider_customer_id IS NOT NULL;

-- Append-only usage ledger. (org_id, meter, source_id) is UNIQUE: replaying the same audit finish, LLM call or
-- monitoring run can never count twice. quantity unit depends on meter: runs = 1, llm_cost_micros = micro-dollars.
CREATE TABLE IF NOT EXISTS usage_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id   uuid,
  meter        text NOT NULL CHECK (meter IN ('audit_run', 'monitoring_run', 'llm_cost_micros')),
  quantity     bigint NOT NULL CHECK (quantity >= 0),
  source_id    uuid NOT NULL,
  -- Billing period (UTC calendar month) the event belongs to, computed by the API from occurred_at.
  period_start date NOT NULL,
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT usage_events_unique_source UNIQUE (org_id, meter, source_id)
);
CREATE INDEX IF NOT EXISTS usage_events_org_period_idx ON usage_events (org_id, period_start, meter);

-- Derived, recomputable totals per org+period (an upsert from usage_events; replays give identical rows).
CREATE TABLE IF NOT EXISTS usage_rollups (
  org_id             uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  period_start       date NOT NULL,
  audit_runs         bigint NOT NULL DEFAULT 0 CHECK (audit_runs >= 0),
  monitoring_runs    bigint NOT NULL DEFAULT 0 CHECK (monitoring_runs >= 0),
  llm_cost_micros    bigint NOT NULL DEFAULT 0 CHECK (llm_cost_micros >= 0),
  computed_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, period_start)
);

-- Read-only mirror of provider invoices. The app never creates an invoice itself; rows come from verified
-- provider webhooks only. Money is shown as provider-reported cents; we do not recompute tax.
CREATE TABLE IF NOT EXISTS invoices (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  provider            text NOT NULL CHECK (provider IN ('stripe')),
  provider_invoice_id text NOT NULL CHECK (char_length(provider_invoice_id) <= 200),
  status              text NOT NULL CHECK (status IN ('draft', 'open', 'paid', 'void', 'uncollectible')),
  currency            text NOT NULL CHECK (currency ~ '^[a-z]{3}$'),
  amount_due_cents    bigint NOT NULL CHECK (amount_due_cents >= 0),
  amount_paid_cents   bigint NOT NULL CHECK (amount_paid_cents >= 0),
  period_start        timestamptz,
  period_end          timestamptz,
  -- Hosted invoice page on the provider's own domain; the API only stores https URLs.
  hosted_url          text CHECK (hosted_url IS NULL OR (hosted_url ~ '^https://' AND char_length(hosted_url) <= 1000)),
  issued_at           timestamptz,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoices_provider_unique UNIQUE (provider, provider_invoice_id)
);
CREATE INDEX IF NOT EXISTS invoices_org_idx ON invoices (org_id, issued_at DESC);

-- Webhook de-duplication. The receiver does not know the org before verifying, so this table is touched only
-- through billing_claim_webhook_event() (SECURITY DEFINER); audit_app has no direct grant.
CREATE TABLE IF NOT EXISTS billing_webhook_events (
  provider          text NOT NULL,
  provider_event_id text NOT NULL CHECK (char_length(provider_event_id) <= 200),
  received_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, provider_event_id)
);

-- ================================================================== notifications
-- Destinations: signed webhooks and email. The webhook signing secret is stored ENCRYPTED (AES-256-GCM, key from
-- NOTIFY_SECRET_KEY, AAD = destination id); it is shown once at creation and never returned again.
CREATE TABLE IF NOT EXISTS notification_destinations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id               uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  kind                 text NOT NULL CHECK (kind IN ('webhook', 'email')),
  label                text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 80),
  url                  text CHECK (url IS NULL OR (url ~ '^https://' AND char_length(url) <= 2000)),
  email_address        text CHECK (email_address IS NULL OR char_length(email_address) BETWEEN 3 AND 254),
  secret_ciphertext    bytea,
  event_kinds          text[] NOT NULL
                         CHECK (event_kinds <@ ARRAY['audit.finished', 'regression.detected', 'finding.critical_new', 'test.ping']::text[]
                                AND cardinality(event_kinds) BETWEEN 1 AND 4),
  enabled              boolean NOT NULL DEFAULT true,
  disabled_reason      text CHECK (disabled_reason IS NULL OR disabled_reason IN ('manual', 'too_many_failures', 'unsafe_target')),
  -- Email is only ever sent to an address whose ownership was confirmed (flow: open question, see integration).
  verified_at          timestamptz,
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  created_by           uuid NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nd_shape CHECK (
    (kind = 'webhook' AND url IS NOT NULL AND secret_ciphertext IS NOT NULL AND email_address IS NULL)
    OR
    (kind = 'email'   AND email_address IS NOT NULL AND url IS NULL AND secret_ciphertext IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS nd_org_idx ON notification_destinations (org_id, created_at DESC);

-- Outbox: one row per event, written inside the audit-finish transaction. dedupe_key makes finish retries safe.
CREATE TABLE IF NOT EXISTS notification_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('audit.finished', 'regression.detected', 'finding.critical_new', 'test.ping')),
  project_id uuid,
  audit_id   uuid,
  -- Allow-listed fields only (ids, counts, severities, rule ids). Built by payload-builder.ts, never raw findings.
  payload    jsonb NOT NULL,
  dedupe_key text NOT NULL CHECK (char_length(dedupe_key) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ne_dedupe UNIQUE (org_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS ne_org_created_idx ON notification_events (org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  event_id        uuid NOT NULL REFERENCES notification_events (id) ON DELETE CASCADE,
  destination_id  uuid NOT NULL REFERENCES notification_destinations (id) ON DELETE CASCADE,
  status          text NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'delivered', 'failed', 'skipped')),
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_attempt_at timestamptz,
  last_http_status integer,
  -- Fixed vocabulary only; never a response body or an exception message (they can echo secrets).
  last_error_code text CHECK (last_error_code IS NULL OR last_error_code IN
                    ('http_4xx', 'http_5xx', 'timeout', 'network', 'blocked_target', 'not_configured',
                     'unverified_destination', 'destination_disabled', 'decrypt_failed', 'unsafe_payload')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nde_unique UNIQUE (event_id, destination_id)
);
CREATE INDEX IF NOT EXISTS nde_due_idx ON notification_deliveries (next_attempt_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS nde_org_idx ON notification_deliveries (org_id, created_at DESC);

-- ===================================================================== monitoring
CREATE TABLE IF NOT EXISTS monitoring_schedules (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id    uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  -- 5-field cron subset, UTC (packages/shared/src/monitoring.ts is the grammar; the API validates it).
  cron          text NOT NULL CHECK (char_length(cron) BETWEEN 9 AND 100),
  profile       text NOT NULL CHECK (profile IN ('quick', 'standard', 'deep')),
  paused        boolean NOT NULL DEFAULT false,
  next_run_at   timestamptz NOT NULL,
  last_run_at   timestamptz,
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ms_one_per_project UNIQUE (org_id, project_id)
);
CREATE INDEX IF NOT EXISTS ms_due_idx ON monitoring_schedules (next_run_at) WHERE paused = false;

-- One row per (schedule, planned slot). UNIQUE(schedule_id, slot_at) makes the scheduler tick idempotent across
-- API replicas and restarts.
CREATE TABLE IF NOT EXISTS monitoring_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  schedule_id uuid NOT NULL REFERENCES monitoring_schedules (id) ON DELETE CASCADE,
  project_id  uuid NOT NULL,
  slot_at     timestamptz NOT NULL,
  status      text NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued', 'started', 'skipped', 'failed')),
  skip_reason text CHECK (skip_reason IS NULL OR skip_reason IN
                ('paused', 'monthly_run_limit', 'previous_run_in_progress', 'no_snapshot', 'project_missing',
                 'feature_disabled', 'start_failed')),
  audit_id    uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mr_unique_slot UNIQUE (schedule_id, slot_at)
);
CREATE INDEX IF NOT EXISTS mr_org_idx ON monitoring_runs (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS mr_audit_idx ON monitoring_runs (audit_id) WHERE audit_id IS NOT NULL;

-- ------------------------------------------------------------ same-org parent guards
-- A plain FK is checked as table owner and would not stop org B pointing at org A's row (same reason as 0019).
CREATE OR REPLACE FUNCTION ms_check_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = NEW.project_id AND p.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'project_id must reference a project of the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ms_parent_check ON monitoring_schedules;
CREATE TRIGGER ms_parent_check BEFORE INSERT ON monitoring_schedules
  FOR EACH ROW EXECUTE FUNCTION ms_check_parent();

CREATE OR REPLACE FUNCTION nde_check_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM notification_events e WHERE e.id = NEW.event_id AND e.org_id = NEW.org_id)
     OR NOT EXISTS (SELECT 1 FROM notification_destinations d WHERE d.id = NEW.destination_id AND d.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'event and destination must belong to the same org' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS nde_parent_check ON notification_deliveries;
CREATE TRIGGER nde_parent_check BEFORE INSERT ON notification_deliveries
  FOR EACH ROW EXECUTE FUNCTION nde_check_parent();

-- ------------------------------------------------- cross-tenant background helpers
-- The scheduler and dispatcher run with no tenant context, so they cannot read RLS tables directly. These
-- SECURITY DEFINER functions (owned by audit_migrator, which has the migrator_all policy) expose ONLY the minimum:
-- ids needed to then re-enter a tenant transaction via DbService.withTenant. search_path is pinned.

-- Claims due schedules: advances next_run_at to a far-future lease so a second replica cannot claim the same
-- slot; the app then sets the real next_run_at after enqueueing (or the lease simply expires in 10 minutes).
CREATE OR REPLACE FUNCTION monitoring_claim_due(p_limit integer)
RETURNS TABLE (schedule_id uuid, org_id uuid, slot_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT s.id, s.next_run_at AS slot
      FROM monitoring_schedules s
     WHERE s.paused = false AND s.next_run_at <= now()
     ORDER BY s.next_run_at
     LIMIT LEAST(GREATEST(p_limit, 1), 200)
       FOR UPDATE SKIP LOCKED
  ), upd AS (
    UPDATE monitoring_schedules s
       SET next_run_at = now() + interval '10 minutes'
      FROM due WHERE s.id = due.id
    RETURNING s.id, s.org_id, due.slot
  )
  SELECT upd.id, upd.org_id, upd.slot FROM upd;
END $$;
REVOKE ALL ON FUNCTION monitoring_claim_due(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION monitoring_claim_due(integer) TO audit_app;

-- Claims due deliveries with a 2-minute lease (so a crashed worker's rows come back).
CREATE OR REPLACE FUNCTION notification_claim_due(p_limit integer)
RETURNS TABLE (delivery_id uuid, org_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT d.id FROM notification_deliveries d
     WHERE d.status = 'pending' AND d.next_attempt_at <= now()
     ORDER BY d.next_attempt_at
     LIMIT LEAST(GREATEST(p_limit, 1), 200)
       FOR UPDATE SKIP LOCKED
  ), upd AS (
    UPDATE notification_deliveries d
       SET next_attempt_at = now() + interval '2 minutes'
      FROM due WHERE d.id = due.id
    RETURNING d.id, d.org_id
  )
  SELECT upd.id, upd.org_id FROM upd;
END $$;
REVOKE ALL ON FUNCTION notification_claim_due(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notification_claim_due(integer) TO audit_app;

-- Provider webhooks carry a customer id, not an org: resolve it without tenant context.
CREATE OR REPLACE FUNCTION billing_resolve_org(p_provider text, p_customer text)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT org_id FROM org_subscriptions WHERE provider = p_provider AND provider_customer_id = p_customer LIMIT 1
$$;
REVOKE ALL ON FUNCTION billing_resolve_org(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_resolve_org(text, text) TO audit_app;

-- Returns true only the first time an event id is seen (idempotent webhook processing).
CREATE OR REPLACE FUNCTION billing_claim_webhook_event(p_provider text, p_event text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  INSERT INTO billing_webhook_events (provider, provider_event_id) VALUES (p_provider, p_event)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;
REVOKE ALL ON FUNCTION billing_claim_webhook_event(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_claim_webhook_event(text, text) TO audit_app;

-- ------------------------------------------------------------------ RLS + grants
-- Macro-free on purpose: explicit statements are easier to review.

-- plans: global read-only catalog.
ALTER TABLE plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE plans FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON plans FROM audit_app;
GRANT SELECT ON plans TO audit_app;
DROP POLICY IF EXISTS plans_read ON plans;
CREATE POLICY plans_read ON plans FOR SELECT TO audit_app USING (active);
DROP POLICY IF EXISTS migrator_all ON plans;
CREATE POLICY migrator_all ON plans TO audit_migrator USING (true) WITH CHECK (true);

-- billing_webhook_events: no app access at all (only the SECURITY DEFINER function). The deny policy keeps the
-- "RLS on every table" invariant honest.
ALTER TABLE billing_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_webhook_events FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON billing_webhook_events FROM audit_app;
DROP POLICY IF EXISTS deny_app ON billing_webhook_events;
CREATE POLICY deny_app ON billing_webhook_events TO audit_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS migrator_all ON billing_webhook_events;
CREATE POLICY migrator_all ON billing_webhook_events TO audit_migrator USING (true) WITH CHECK (true);

-- org_subscriptions: read + insert + update of provider-driven columns (the webhook handler runs as the tenant).
ALTER TABLE org_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_subscriptions FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON org_subscriptions FROM audit_app;
GRANT SELECT, INSERT ON org_subscriptions TO audit_app;
GRANT UPDATE (plan_id, status, provider, provider_customer_id, provider_subscription_id,
              current_period_start, current_period_end, cancel_at_period_end, updated_at)
  ON org_subscriptions TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON org_subscriptions;
CREATE POLICY tenant_isolation ON org_subscriptions TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON org_subscriptions;
CREATE POLICY migrator_all ON org_subscriptions TO audit_migrator USING (true) WITH CHECK (true);

-- usage_events: append-only (SELECT, INSERT). No UPDATE or DELETE: it is the billing audit trail.
ALTER TABLE usage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_events FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON usage_events FROM audit_app;
GRANT SELECT, INSERT ON usage_events TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON usage_events;
CREATE POLICY tenant_isolation ON usage_events TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON usage_events;
CREATE POLICY migrator_all ON usage_events TO audit_migrator USING (true) WITH CHECK (true);

-- usage_rollups: derived, upserted. No DELETE.
ALTER TABLE usage_rollups ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_rollups FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON usage_rollups FROM audit_app;
GRANT SELECT, INSERT ON usage_rollups TO audit_app;
GRANT UPDATE (audit_runs, monitoring_runs, llm_cost_micros, computed_at) ON usage_rollups TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON usage_rollups;
CREATE POLICY tenant_isolation ON usage_rollups TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON usage_rollups;
CREATE POLICY migrator_all ON usage_rollups TO audit_migrator USING (true) WITH CHECK (true);

-- invoices: mirror. The API writes it only from verified webhooks; no DELETE.
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON invoices FROM audit_app;
GRANT SELECT, INSERT ON invoices TO audit_app;
GRANT UPDATE (status, amount_due_cents, amount_paid_cents, period_start, period_end, hosted_url, issued_at, updated_at)
  ON invoices TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON invoices;
CREATE POLICY tenant_isolation ON invoices TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON invoices;
CREATE POLICY migrator_all ON invoices TO audit_migrator USING (true) WITH CHECK (true);

-- notification_destinations: owners create/edit/remove through the API (role check in the controller).
ALTER TABLE notification_destinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_destinations FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON notification_destinations FROM audit_app;
GRANT SELECT, INSERT, DELETE ON notification_destinations TO audit_app;
-- secret_ciphertext is updatable only so the owner can rotate a signing secret (written, never read back to a user).
GRANT UPDATE (label, event_kinds, enabled, disabled_reason, verified_at, consecutive_failures, secret_ciphertext, updated_at)
  ON notification_destinations TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON notification_destinations;
CREATE POLICY tenant_isolation ON notification_destinations TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON notification_destinations;
CREATE POLICY migrator_all ON notification_destinations TO audit_migrator USING (true) WITH CHECK (true);

-- notification_events: append-only outbox / audit trail.
ALTER TABLE notification_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_events FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON notification_events FROM audit_app;
GRANT SELECT, INSERT ON notification_events TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON notification_events;
CREATE POLICY tenant_isolation ON notification_events TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON notification_events;
CREATE POLICY migrator_all ON notification_events TO audit_migrator USING (true) WITH CHECK (true);

-- notification_deliveries: delivery log. Only the delivery-state columns can change; rows are never deleted by
-- the app (they cascade away with the org or event retention).
ALTER TABLE notification_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_deliveries FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON notification_deliveries FROM audit_app;
GRANT SELECT, INSERT ON notification_deliveries TO audit_app;
GRANT UPDATE (status, attempts, next_attempt_at, last_attempt_at, last_http_status, last_error_code)
  ON notification_deliveries TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON notification_deliveries;
CREATE POLICY tenant_isolation ON notification_deliveries TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON notification_deliveries;
CREATE POLICY migrator_all ON notification_deliveries TO audit_migrator USING (true) WITH CHECK (true);

-- monitoring_schedules
ALTER TABLE monitoring_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitoring_schedules FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON monitoring_schedules FROM audit_app;
GRANT SELECT, INSERT, DELETE ON monitoring_schedules TO audit_app;
GRANT UPDATE (cron, profile, paused, next_run_at, last_run_at, updated_at) ON monitoring_schedules TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON monitoring_schedules;
CREATE POLICY tenant_isolation ON monitoring_schedules TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON monitoring_schedules;
CREATE POLICY migrator_all ON monitoring_schedules TO audit_migrator USING (true) WITH CHECK (true);

-- monitoring_runs: history of what the scheduler did (including skips, so a skipped night is visible, not silent).
ALTER TABLE monitoring_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitoring_runs FORCE  ROW LEVEL SECURITY;
REVOKE ALL ON monitoring_runs FROM audit_app;
GRANT SELECT, INSERT ON monitoring_runs TO audit_app;
GRANT UPDATE (status, skip_reason, audit_id, updated_at) ON monitoring_runs TO audit_app;
DROP POLICY IF EXISTS tenant_isolation ON monitoring_runs;
CREATE POLICY tenant_isolation ON monitoring_runs TO audit_app
  USING      (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org_id', true), '')::uuid);
DROP POLICY IF EXISTS migrator_all ON monitoring_runs;
CREATE POLICY migrator_all ON monitoring_runs TO audit_migrator USING (true) WITH CHECK (true);

COMMIT;
