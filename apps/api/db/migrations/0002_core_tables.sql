-- 0002_core_tables.sql
-- Core tables for Sprint 1. Column names follow docs/06 where it defines them.
-- Table-level grants and RLS are in 0003.
BEGIN;

-- Shared trigger: keep updated_at current. audit_app needs EXECUTE because
-- trigger functions are checked against the role performing the DML.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION set_updated_at() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION set_updated_at() TO audit_app;

-- users: GLOBAL (no org_id). Reachable by audit_app only via auth_* functions.
-- Email uniqueness is case-insensitive through the lower(email) index
-- (docs/06 says citext; a functional index avoids needing that extension).
CREATE TABLE IF NOT EXISTS users (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email             text NOT NULL CHECK (position('@' in email) > 1 AND length(email) <= 254),
  password_hash     text,                          -- Argon2id; null for SSO-only
  mfa_enabled       boolean NOT NULL DEFAULT false,
  mfa_secret        bytea,                         -- TOTP secret (encrypted by the app)
  email_verified_at timestamptz,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  last_login_at     timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uq ON users (lower(email));

-- organizations: the tenant. Its own id is the tenant key (no org_id column).
CREATE TABLE IF NOT EXISTS organizations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  slug           text NOT NULL UNIQUE,
  plan           text NOT NULL DEFAULT 'free',
  data_region    text NOT NULL DEFAULT 'us',
  retention_days integer NOT NULL DEFAULT 30 CHECK (retention_days > 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz
);

-- org_members: tenant table. Sprint 1 roles are owner|member; widen the CHECK
-- (admin, viewer, auditor from docs/06) in the sprint that adds them.
CREATE TABLE IF NOT EXISTS org_members (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('owner', 'member')),
  invited_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);
CREATE INDEX IF NOT EXISTS org_members_org_id_idx  ON org_members (org_id);
CREATE INDEX IF NOT EXISTS org_members_user_id_idx ON org_members (user_id);

-- sessions: only the SHA-256 of the cookie token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  org_id       uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  token_hash   bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  last_used_at timestamptz,
  ip           inet,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_org_id_idx     ON sessions (org_id);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx    ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions (expires_at);

-- projects: minimal columns for Sprint 1 RLS testing; Sprint 2 extends.
CREATE TABLE IF NOT EXISTS projects (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  source_type    text NOT NULL CHECK (source_type IN ('github', 'zip')),
  default_branch text,
  detected_stack jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by     uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  archived_at    timestamptz,
  UNIQUE (org_id, name)
);
CREATE INDEX IF NOT EXISTS projects_org_id_created_idx ON projects (org_id, created_at DESC);

-- audit_log: append-only (enforced by grants in 0003). Foreign keys are plain
-- NO ACTION so deleting an org or user that has history is refused rather than
-- silently rewriting or removing log rows. Monthly partitioning from docs/06
-- is deferred.
CREATE TABLE IF NOT EXISTS audit_log (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id),
  actor_user_id uuid REFERENCES users (id),
  actor_type    text NOT NULL DEFAULT 'user' CHECK (actor_type IN ('user', 'system', 'support')),
  action        text NOT NULL,
  resource_type text,
  resource_id   uuid,
  ip            inet,
  user_agent    text,
  metadata      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_log_org_created_idx ON audit_log (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_resource_idx    ON audit_log (resource_type, resource_id);

-- updated_at triggers (drop first so re-running is safe).
DROP TRIGGER IF EXISTS users_set_updated_at         ON users;
CREATE TRIGGER users_set_updated_at         BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS organizations_set_updated_at ON organizations;
CREATE TRIGGER organizations_set_updated_at BEFORE UPDATE ON organizations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS org_members_set_updated_at   ON org_members;
CREATE TRIGGER org_members_set_updated_at   BEFORE UPDATE ON org_members
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS projects_set_updated_at      ON projects;
CREATE TRIGGER projects_set_updated_at      BEFORE UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
