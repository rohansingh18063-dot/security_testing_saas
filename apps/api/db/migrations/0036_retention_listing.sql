-- 0036_retention_listing.sql
-- Cross-tenant, READ-ONLY listing of ORGANISATIONS that have raw source due for deletion, for the scheduled
-- retention sweeper. audit_app is bound by RLS to one org, so it cannot list "all orgs"; this SECURITY DEFINER
-- function (owner audit_migrator, which has migrator_all policies on the tables below) returns only
-- (org_id, retention_days, due_projects): no names, keys or other data. The sweeper then handles each org inside
-- that org's own tenant context (RLS applies again), so one org never sees another's rows.
--
-- A project counts as due when ALL hold:
--   * it has an uploads or snapshots row with object_deleted_at IS NULL;
--   * the NEWEST such source is older than the org's source_retention_days (30 when the org has no policy row);
--     for source_retention_days = 0 ("delete when an audit finishes") the safety-net threshold is 1 hour, so the
--     sweeper catches a project whose finish hook did not run or whose enqueue was lost;
--   * no audit of the project is created/queued/running;
--   * no source_deletions row of the project is queued or running.
--
-- p_limit caps the number of orgs returned (1..1000, default 200). Orgs with the most due projects come first.
-- Same hardening as 0015: fixed search_path with pg_catalog first, schema-qualified objects, EXECUTE revoked from
-- PUBLIC and granted to audit_app only. STABLE: it never writes. Does not replace or alter 0015.
BEGIN;

CREATE OR REPLACE FUNCTION retention_list_due_orgs(p_limit integer DEFAULT 200)
RETURNS TABLE (org_id uuid, retention_days integer, due_projects integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_limit integer := LEAST(GREATEST(coalesce(p_limit, 200), 1), 1000);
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
  ),
  per_project AS (
    SELECT src.org_id, src.project_id, pg_catalog.max(src.created_at) AS newest
      FROM src
     GROUP BY src.org_id, src.project_id
  ),
  due AS (
    SELECT pp.org_id,
           coalesce(p.source_retention_days, 30) AS days,
           pp.project_id
      FROM per_project pp
      LEFT JOIN public.org_policies p ON p.org_id = pp.org_id
     WHERE pp.newest < pg_catalog.now() - (
             CASE WHEN coalesce(p.source_retention_days, 30) = 0
                  THEN interval '1 hour'
                  ELSE pg_catalog.make_interval(days => coalesce(p.source_retention_days, 30))
             END)
       AND NOT EXISTS (
             SELECT 1 FROM public.audits a
              WHERE a.project_id = pp.project_id AND a.status IN ('created', 'queued', 'running'))
       AND NOT EXISTS (
             SELECT 1 FROM public.source_deletions d
              WHERE d.project_id = pp.project_id AND d.status IN ('queued', 'running'))
  )
  SELECT due.org_id, due.days::integer, pg_catalog.count(*)::integer
    FROM due
   GROUP BY due.org_id, due.days
   ORDER BY pg_catalog.count(*) DESC, due.org_id
   LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION retention_list_due_orgs(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION retention_list_due_orgs(integer) TO audit_app;

COMMIT;
