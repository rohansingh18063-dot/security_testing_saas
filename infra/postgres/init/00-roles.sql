-- Runs once, on first initialisation of an empty postgres volume.
-- Passwords below are obviously fake, local-dev only.

-- audit_migrator: runs migrations and OWNS all tables, functions and policies.
CREATE ROLE audit_migrator LOGIN PASSWORD 'migrator_dev_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

-- audit_app: the role the API connects as at runtime.
-- NOT a superuser and NOT BYPASSRLS, so row-level security always applies to it.
-- It must NEVER own tables: table owners bypass RLS unless FORCE ROW LEVEL SECURITY
-- is set, so ownership stays with audit_migrator.
-- Created with LOGIN for local dev; a deployed setup may switch to NOLOGIN plus
-- membership in a login role.
CREATE ROLE audit_app LOGIN PASSWORD 'app_dev_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

GRANT CONNECT ON DATABASE audit TO audit_app, audit_migrator;
GRANT USAGE, CREATE ON SCHEMA public TO audit_migrator;
-- Needed for migration 0001's CREATE EXTENSION pgcrypto (trusted extension).
GRANT CREATE ON DATABASE audit TO audit_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO audit_app;

-- Anything the migrator creates later is automatically usable by the app role
-- (data access only, no DDL).
ALTER DEFAULT PRIVILEGES FOR ROLE audit_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO audit_app;
ALTER DEFAULT PRIVILEGES FOR ROLE audit_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO audit_app;

-- Sprint 1: RLS policies (ENABLE + FORCE ROW LEVEL SECURITY, keyed on the tenant
-- setting) are added by migrations, not here. This file only creates roles.
