-- 0015_retention_sweep.sql
-- Cross-tenant, READ-ONLY lookup for the daily retention sweeper. audit_app is bound by RLS to one org, so it
-- cannot list "all orgs"; this SECURITY DEFINER function (owner audit_migrator, which has migrator_all policies
-- on the tables below) returns only (org_id, project_id) pairs: no names, keys or other data.
--
-- A project is listed when ALL hold:
--   * it has an uploads or snapshots row with object_deleted_at IS NULL and created_at older than that org's
--     org_policies.source_retention_days days (30 when the org has no policy row);
--   * source_retention_days > 0 (0 means "delete when an audit finishes", handled by a finish hook, not by age);
--   * no audit of the project is created/queued/running (the source is still in use);
--   * no source_deletions row for the project is queued or running.
--
-- Same hardening as 0004/0005/0014: fixed search_path with pg_catalog first, schema-qualified tables, EXECUTE
-- revoked from PUBLIC and granted to audit_app only. STABLE: it never writes.
BEGIN;

CREATE OR REPLACE FUNCTION retention_find_expired_sources()
RETURNS TABLE (org_id uuid, project_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH src AS (
    SELECT u.org_id, u.project_id, u.created_at
      FROM public.uploads u
     WHERE u.object_deleted_at IS NULL
    UNION ALL
    SELECT s.org_id, s.project_id, s.created_at
      FROM public.snapshots s
     WHERE s.object_deleted_at IS NULL
  )
  SELECT DISTINCT src.org_id, src.project_id
    FROM src
    LEFT JOIN public.org_policies p ON p.org_id = src.org_id
   WHERE coalesce(p.source_retention_days, 30) > 0
     AND src.created_at < pg_catalog.now() - pg_catalog.make_interval(days => coalesce(p.source_retention_days, 30))
     AND NOT EXISTS (
           SELECT 1 FROM public.audits a
            WHERE a.project_id = src.project_id AND a.status IN ('created', 'queued', 'running'))
     AND NOT EXISTS (
           SELECT 1 FROM public.source_deletions d
            WHERE d.project_id = src.project_id AND d.status IN ('queued', 'running'));
END;
$$;

REVOKE ALL ON FUNCTION retention_find_expired_sources() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION retention_find_expired_sources() TO audit_app;

COMMIT;
