-- 0001_roles_and_extensions.sql
-- Runs as audit_migrator. Roles themselves are created by
-- infra/postgres/init/00-roles.sql (superuser, first volume init); this
-- migration only does what audit_migrator is allowed to do.
BEGIN;

-- pgcrypto: needs CREATE on the database for audit_migrator (granted in
-- 00-roles.sql). A no-op if a superuser already installed it.
-- (gen_random_uuid() itself is built in since PG13; pgcrypto is kept for
-- digest()/gen_random_bytes() used by later sprints.)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Nobody but the migrator creates objects in public. In PG15+ PUBLIC already
-- lacks CREATE; as a non-owner these two statements may only warn, never fail.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO audit_app;

-- Tables later created by audit_migrator: the app role gets plain data access.
-- Migrations that need less (users, audit_log, sessions ...) REVOKE explicitly
-- (see 0003); they do not rely on these defaults being absent.
ALTER DEFAULT PRIVILEGES FOR ROLE audit_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO audit_app;
ALTER DEFAULT PRIVILEGES FOR ROLE audit_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO audit_app;

-- Postgres grants EXECUTE on new functions to PUBLIC by default. Turn that off
-- so every function is callable only by roles granted explicitly.
ALTER DEFAULT PRIVILEGES FOR ROLE audit_migrator
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

COMMIT;
