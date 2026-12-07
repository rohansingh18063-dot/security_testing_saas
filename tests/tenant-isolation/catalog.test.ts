import { afterAll, describe, expect, it } from 'vitest';
import { asMigrator, closePools } from './setup/db';

/**
 * Structural checks against pg_catalog. These catch the failure that row-level tests
 * cannot: a NEW table that was added without RLS, or a privilege that was widened.
 */
afterAll(closePools);

const AUTH_FUNCTIONS = [
  'auth_create_account',
  'auth_get_user_by_email',
  'auth_create_session',
  'auth_get_session',
  'auth_revoke_session',
  'auth_get_user_public',
  'org_member_directory',
];

describe('row-level security is on for every tenant table', () => {
  it('every public table with an org_id column has RLS enabled, forced, and a policy', async () => {
    const rows = await asMigrator<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      policies: string;
    }>(`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity,
             (select count(*) from pg_policy p where p.polrelid = c.oid)::text as policies
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relkind in ('r', 'p')
         and not c.relispartition            -- policies are inherited via the partitioned parent
         and exists (select 1 from pg_attribute a
                      where a.attrelid = c.oid and a.attname = 'org_id'
                        and a.attnum > 0 and not a.attisdropped)
       order by c.relname`);

    // Guard against the query silently matching nothing.
    const names = rows.map((r) => r.relname);
    for (const expected of ['org_members', 'sessions', 'projects', 'audit_log', 'uploads', 'snapshots',
      'org_policies', 'snapshot_detections', 'audits', 'audit_modules', 'audit_events', 'audit_findings',
      'audit_dependencies', 'audit_artifacts', 'audit_dependency_scans',
      'github_installations', 'github_repos', 'architecture_nodes', 'architecture_edges', 'api_endpoints',
      'db_entities', 'db_relations', 'suppressions', 'snapshot_manifests']) {
      expect(names, `${expected} should have an org_id column`).toContain(expected);
    }

    for (const r of rows) {
      expect(r.relrowsecurity, `${r.relname}: ENABLE ROW LEVEL SECURITY missing`).toBe(true);
      expect(r.relforcerowsecurity, `${r.relname}: FORCE ROW LEVEL SECURITY missing`).toBe(true);
      expect(Number(r.policies), `${r.relname}: no policy defined`).toBeGreaterThan(0);
    }
  });

  it('organizations (keyed by its own id) also has forced RLS and a policy', async () => {
    const [r] = await asMigrator<{ relrowsecurity: boolean; relforcerowsecurity: boolean; policies: string }>(`
      select c.relrowsecurity, c.relforcerowsecurity,
             (select count(*) from pg_policy p where p.polrelid = c.oid)::text as policies
        from pg_class c where c.oid = 'public.organizations'::regclass`);
    expect(r.relrowsecurity).toBe(true);
    expect(r.relforcerowsecurity).toBe(true);
    expect(Number(r.policies)).toBeGreaterThan(0);
  });
});

describe('audit_app role', () => {
  it('is not superuser and not BYPASSRLS', async () => {
    const [r] = await asMigrator<{ rolsuper: boolean; rolbypassrls: boolean }>(
      "select rolsuper, rolbypassrls from pg_roles where rolname = 'audit_app'",
    );
    expect(r, 'role audit_app must exist').toBeDefined();
    expect(r.rolsuper).toBe(false);
    expect(r.rolbypassrls).toBe(false);
  });

  it('owns no relations (owners can sidestep RLS)', async () => {
    const owned = await asMigrator<{ relname: string }>(`
      select c.relname from pg_class c
       where c.relowner = (select oid from pg_roles where rolname = 'audit_app')
         and c.relkind in ('r', 'p', 'v', 'm', 'f')`);
    expect(owned.map((o) => o.relname)).toEqual([]);
  });

  it('audit_log: SELECT and INSERT only (append-only)', async () => {
    const [r] = await asMigrator<Record<string, boolean>>(`
      select has_table_privilege('audit_app', 'public.audit_log', 'SELECT')   as sel,
             has_table_privilege('audit_app', 'public.audit_log', 'INSERT')   as ins,
             has_table_privilege('audit_app', 'public.audit_log', 'UPDATE')   as upd,
             has_table_privilege('audit_app', 'public.audit_log', 'DELETE')   as del,
             has_table_privilege('audit_app', 'public.audit_log', 'TRUNCATE') as trunc,
             has_any_column_privilege('audit_app', 'public.audit_log', 'UPDATE') as colupd`);
    expect(r.sel).toBe(true);
    expect(r.ins).toBe(true);
    expect(r.upd).toBe(false);
    expect(r.del).toBe(false);
    expect(r.trunc).toBe(false);
    expect(r.colupd).toBe(false);
  });

  // Sprint 2 tables: explicit RLS + policy shape (the generic loop above is the safety net).
  describe.each(['uploads', 'snapshots', 'org_policies', 'snapshot_detections', 'audits', 'audit_modules', 'audit_events', 'audit_findings',
    'audit_dependencies', 'audit_artifacts', 'audit_dependency_scans'])('%s', (table: string) => {
    it('has forced RLS and an audit_app policy with USING and WITH CHECK on app.current_org_id', async () => {
      const [t] = await asMigrator<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        'select relrowsecurity, relforcerowsecurity from pg_class where oid = $1::regclass',
        [`public.${table}`],
      );
      expect(t.relrowsecurity).toBe(true);
      expect(t.relforcerowsecurity).toBe(true);
      const pols = await asMigrator<{ polname: string; using_expr: string | null; check_expr: string | null; roles: string }>(
        `select p.polname,
                pg_get_expr(p.polqual, p.polrelid)      as using_expr,
                pg_get_expr(p.polwithcheck, p.polrelid) as check_expr,
                coalesce((select string_agg(r.rolname, ',') from pg_roles r where r.oid = any (p.polroles)), 'PUBLIC') as roles
           from pg_policy p where p.polrelid = $1::regclass`,
        [`public.${table}`],
      );
      // The policy that applies to the runtime role must filter and check on the tenant GUC.
      const appPolicies = pols.filter((p) => p.roles.split(',').includes('audit_app') || p.roles === 'PUBLIC');
      expect(appPolicies.length, `${table}: no policy applies to audit_app`).toBeGreaterThan(0);
      for (const p of appPolicies) {
        expect(p.using_expr ?? '', `${p.polname} USING`).toContain('app.current_org_id');
        expect(p.check_expr ?? '', `${p.polname} WITH CHECK`).toContain('app.current_org_id');
      }
    });

    it('audit_app has no DELETE or TRUNCATE', async () => {
      const [r] = await asMigrator<Record<string, boolean>>(
        `select has_table_privilege('audit_app', $1, 'DELETE')   as del,
                has_table_privilege('audit_app', $1, 'TRUNCATE') as trunc`,
        [`public.${table}`],
      );
      expect(r.del).toBe(false);
      expect(r.trunc).toBe(false);
    });
  });

  it('uploads: audit_app can SELECT, INSERT and UPDATE', async () => {
    const [r] = await asMigrator<Record<string, boolean>>(`
      select has_table_privilege('audit_app', 'public.uploads', 'SELECT') as sel,
             has_table_privilege('audit_app', 'public.uploads', 'INSERT') as ins,
             has_table_privilege('audit_app', 'public.uploads', 'UPDATE') as upd`);
    expect(r).toEqual({ sel: true, ins: true, upd: true });
  });

  it('snapshots: SELECT and INSERT only (immutable; no table-level UPDATE, one column grant since 0012)', async () => {
    const [r] = await asMigrator<Record<string, boolean>>(`
      select has_table_privilege('audit_app', 'public.snapshots', 'SELECT') as sel,
             has_table_privilege('audit_app', 'public.snapshots', 'INSERT') as ins,
             has_table_privilege('audit_app', 'public.snapshots', 'UPDATE') as upd`);
    expect(r.sel).toBe(true);
    expect(r.ins).toBe(true);
    expect(r.upd).toBe(false);
    // Migration 0012 opens exactly one column (object_deleted_at, set when the raw source is deleted).
    const cols = await asMigrator<{ attname: string }>(`
      select a.attname from pg_attribute a
       where a.attrelid = 'public.snapshots'::regclass and a.attnum > 0 and not a.attisdropped
         and has_column_privilege('audit_app', a.attrelid, a.attnum, 'UPDATE')
       order by a.attname`);
    expect(cols.map((c) => c.attname)).toEqual(['object_deleted_at']);
  });

  // Sprint 3 privilege shapes.
  describe.each([
    { table: 'org_policies', upd: true },
    { table: 'audits', upd: true },
    { table: 'audit_modules', upd: true },
    { table: 'snapshot_detections', upd: false },
    { table: 'audit_events', upd: false }, // append-only
    { table: 'audit_findings', upd: false }, // Sprint 4, append-only
    { table: 'audit_dependencies', upd: false }, // Sprint 5, append-only
    { table: 'audit_artifacts', upd: false },
    { table: 'audit_dependency_scans', upd: false },
  ])('$table privileges', ({ table, upd }: { table: string; upd: boolean }) => {
    it(`SELECT and INSERT granted; UPDATE ${upd ? 'granted' : 'denied (table and column level)'}; never DELETE`, async () => {
      const [r] = await asMigrator<Record<string, boolean>>(
        `select has_table_privilege('audit_app', $1, 'SELECT') as sel,
                has_table_privilege('audit_app', $1, 'INSERT') as ins,
                has_table_privilege('audit_app', $1, 'UPDATE') as upd,
                has_any_column_privilege('audit_app', $1, 'UPDATE') as colupd,
                has_table_privilege('audit_app', $1, 'DELETE') as del`,
        [`public.${table}`],
      );
      expect(r.sel).toBe(true);
      expect(r.ins).toBe(true);
      expect(r.del).toBe(false);
      if (upd) {
        expect(r.upd).toBe(true);
      } else {
        expect(r.upd).toBe(false);
        expect(r.colupd).toBe(false);
      }
    });
  });

  it('users: no privileges at all (access only via auth_* functions)', async () => {
    const [r] = await asMigrator<Record<string, boolean>>(`
      select has_table_privilege('audit_app', 'public.users', 'SELECT')     as sel,
             has_table_privilege('audit_app', 'public.users', 'INSERT')     as ins,
             has_table_privilege('audit_app', 'public.users', 'UPDATE')     as upd,
             has_table_privilege('audit_app', 'public.users', 'DELETE')     as del,
             has_any_column_privilege('audit_app', 'public.users', 'SELECT') as colsel,
             has_any_column_privilege('audit_app', 'public.users', 'UPDATE') as colupd`);
    for (const [k, v] of Object.entries(r)) expect(v, `users ${k}`).toBe(false);
  });

  // Migration 0013: global per-user MFA tables (no org_id), reachable only via auth_mfa_* functions.
  it.each(['user_mfa', 'user_mfa_recovery'])('%s: no privileges at all and forced RLS', async (table: string) => {
    const [r] = await asMigrator<Record<string, boolean>>(
      `select has_table_privilege('audit_app', $1, 'SELECT')     as sel,
              has_table_privilege('audit_app', $1, 'INSERT')     as ins,
              has_table_privilege('audit_app', $1, 'UPDATE')     as upd,
              has_table_privilege('audit_app', $1, 'DELETE')     as del,
              has_any_column_privilege('audit_app', $1, 'SELECT') as colsel,
              has_any_column_privilege('audit_app', $1, 'UPDATE') as colupd,
              (select relforcerowsecurity from pg_class where oid = ($1::text)::regclass) as forced`,
      [`public.${table}`],
    );
    const { forced, ...privs } = r;
    for (const [k, v] of Object.entries(privs)) expect(v, `${table} ${k}`).toBe(false);
    expect(forced, `${table}: FORCE ROW LEVEL SECURITY`).toBe(true);
  });
});

describe('Sprint 3 guard triggers', () => {
  // tgtype bits: 1 = ROW, 2 = BEFORE, 4 = INSERT, 16 = UPDATE.
  const triggers = (table: string) =>
    asMigrator<{ tgname: string; tgtype: number; tgenabled: string }>(
      `select tgname, tgtype::int as tgtype, tgenabled from pg_trigger
        where tgrelid = $1::regclass and not tgisinternal`,
      [`public.${table}`],
    );

  it.each(['audits', 'audit_modules'])('%s has an enabled BEFORE UPDATE row trigger (transition guard)', async (table: string) => {
    const t = await triggers(table);
    const guard = t.filter((x) => (x.tgtype & 19) === 19 && x.tgenabled !== 'D');
    expect(guard.length, `${table}: no BEFORE UPDATE FOR EACH ROW trigger`).toBeGreaterThan(0);
  });

  it('audits has an enabled BEFORE INSERT row trigger (snapshot must belong to the project)', async () => {
    const t = await triggers('audits');
    const guard = t.filter((x) => (x.tgtype & 7) === 7 && x.tgenabled !== 'D');
    expect(guard.length).toBeGreaterThan(0);
  });
});

describe('Sprint 4 audit_findings guards', () => {
  it('has the secret-mask CHECK constraint (no unmasked evidence for module 06)', async () => {
    const rows = await asMigrator<{ conname: string; def: string }>(
      `select conname, pg_get_constraintdef(oid) as def from pg_constraint
        where conrelid = 'public.audit_findings'::regclass and contype = 'c'
          and conname = 'audit_findings_secret_masked'`,
    );
    expect(rows.length, 'audit_findings_secret_masked must exist').toBe(1);
    expect(rows[0].def).toContain("'06'");
    expect(rows[0].def).toContain('evidence_masked');
  });

  it('has an enabled BEFORE INSERT row trigger (parent audit must be visible in the same org)', async () => {
    const t = await asMigrator<{ tgname: string; tgtype: number; tgenabled: string }>(
      `select tgname, tgtype::int as tgtype, tgenabled from pg_trigger
        where tgrelid = 'public.audit_findings'::regclass and not tgisinternal`,
    );
    // tgtype bits: 1 = ROW, 2 = BEFORE, 4 = INSERT.
    const guard = t.filter((x) => (x.tgtype & 7) === 7 && x.tgenabled !== 'D');
    expect(guard.length, 'no BEFORE INSERT FOR EACH ROW trigger').toBeGreaterThan(0);
    expect(t.map((x) => x.tgname)).toContain('audit_findings_check_parent');
  });

  it('audit_app has no UPDATE (table or column level), DELETE or TRUNCATE', async () => {
    const [r] = await asMigrator<Record<string, boolean>>(`
      select has_table_privilege('audit_app', 'public.audit_findings', 'UPDATE')   as upd,
             has_any_column_privilege('audit_app', 'public.audit_findings', 'UPDATE') as colupd,
             has_table_privilege('audit_app', 'public.audit_findings', 'DELETE')   as del,
             has_table_privilege('audit_app', 'public.audit_findings', 'TRUNCATE') as trunc`);
    expect(r).toEqual({ upd: false, colupd: false, del: false, trunc: false });
  });
});

describe('Sprint 5 dependency tables', () => {
  it.each([
    ['audit_dependencies', 'audit_dependencies_check_parent'],
    ['audit_artifacts', 'audit_artifacts_check_parent'],
    ['audit_dependency_scans', 'audit_dependency_scans_check_parent'],
  ])('%s has an enabled BEFORE INSERT row trigger (%s)', async (table: string, trigger: string) => {
    const t = await asMigrator<{ tgname: string; tgtype: number; tgenabled: string }>(
      `select tgname, tgtype::int as tgtype, tgenabled from pg_trigger
        where tgrelid = $1::regclass and not tgisinternal`,
      [`public.${table}`],
    );
    // tgtype bits: 1 = ROW, 2 = BEFORE, 4 = INSERT.
    const guard = t.filter((x) => (x.tgtype & 7) === 7 && x.tgenabled !== 'D');
    expect(guard.length, `${table}: no BEFORE INSERT FOR EACH ROW trigger`).toBeGreaterThan(0);
    expect(t.map((x) => x.tgname)).toContain(trigger);
  });

  it.each(['audit_dependencies', 'audit_artifacts', 'audit_dependency_scans'])(
    '%s: audit_app has no UPDATE (table or column level), DELETE or TRUNCATE',
    async (table: string) => {
      const [r] = await asMigrator<Record<string, boolean>>(
        `select has_table_privilege('audit_app', $1, 'UPDATE')   as upd,
                has_any_column_privilege('audit_app', $1, 'UPDATE') as colupd,
                has_table_privilege('audit_app', $1, 'DELETE')   as del,
                has_table_privilege('audit_app', $1, 'TRUNCATE') as trunc`,
        [`public.${table}`],
      );
      expect(r).toEqual({ upd: false, colupd: false, del: false, trunc: false });
    },
  );

  it('audit_artifacts has CHECK constraints on size_bytes (<= 52428800) and sha256 (32 bytes)', async () => {
    const rows = await asMigrator<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint
        where conrelid = 'public.audit_artifacts'::regclass and contype = 'c'`,
    );
    const defs = rows.map((r) => r.def);
    expect(defs.some((d) => d.includes('size_bytes') && d.includes('52428800')), 'size_bytes CHECK').toBe(true);
    expect(defs.some((d) => d.includes('sha256') && d.includes('octet_length') && d.includes('32')), 'sha256 CHECK').toBe(true);
  });

  it('audit_findings has the package columns', async () => {
    const rows = await asMigrator<{ attname: string }>(
      `select attname from pg_attribute
        where attrelid = 'public.audit_findings'::regclass and attnum > 0 and not attisdropped`,
    );
    const cols = rows.map((r) => r.attname);
    for (const c of ['package_ecosystem', 'package_name', 'installed_version', 'fixed_version', 'advisory_ids', 'cvss_score']) {
      expect(cols, c).toContain(c);
    }
  });

  it('the dedupe unique index covers the package name and version, and the mask CHECK is unchanged', async () => {
    const idx = await asMigrator<{ def: string }>(
      `select indexdef as def from pg_indexes where schemaname = 'public' and indexname = 'audit_findings_dedupe'`,
    );
    expect(idx.length, 'audit_findings_dedupe must exist').toBe(1);
    expect(idx[0].def).toContain('package_name');
    expect(idx[0].def).toContain('installed_version');
    const chk = await asMigrator<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint
        where conrelid = 'public.audit_findings'::regclass and conname = 'audit_findings_secret_masked'`,
    );
    expect(chk.length).toBe(1);
    expect(chk[0].def).toContain("'06'");
  });
});

describe('Sprint 3 maintenance functions', () => {
  describe.each(['audit_find_stale_modules', 'audit_find_overdue_audits'])('%s', (fn: string) => {
    it('is SECURITY DEFINER with a pinned search_path', async () => {
      const [r] = await asMigrator<{ prosecdef: boolean; proconfig: string[] | null }>(
        `select p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1`,
        [fn],
      );
      expect(r, `${fn} must exist`).toBeDefined();
      expect(r.prosecdef).toBe(true);
      const sp = (r.proconfig ?? []).find((c) => c.startsWith('search_path='));
      expect(sp).toBeDefined();
      expect(sp!.replace(/\s+/g, '')).toBe('search_path=pg_catalog,public');
    });

    it('is executable by audit_app but not by PUBLIC', async () => {
      const [r] = await asMigrator<{ app_can: boolean; public_can: boolean }>(
        `select has_function_privilege('audit_app', p.oid, 'EXECUTE') as app_can,
                exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                         where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_can
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1`,
        [fn],
      );
      expect(r.app_can).toBe(true);
      expect(r.public_can).toBe(false);
    });
  });
});

describe('auth_* SECURITY DEFINER functions', () => {
  it('all seven (five auth + two directory) exist exactly once', async () => {
    const rows = await asMigrator<{ proname: string }>(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = any($1)`,
      [AUTH_FUNCTIONS],
    );
    expect(rows.map((r) => r.proname).sort()).toEqual([...AUTH_FUNCTIONS].sort());
  });

  describe.each(AUTH_FUNCTIONS)('%s', (fn) => {
    it('is SECURITY DEFINER, owned by audit_migrator, with a fixed search_path', async () => {
      const [r] = await asMigrator<{ prosecdef: boolean; owner: string; proconfig: string[] | null }>(
        `select p.prosecdef, pg_get_userbyid(p.proowner) as owner, p.proconfig
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1`,
        [fn],
      );
      expect(r.prosecdef).toBe(true);
      expect(r.owner).toBe('audit_migrator');
      const sp = (r.proconfig ?? []).find((c) => c.startsWith('search_path='));
      expect(sp, 'search_path must be pinned in the function definition').toBeDefined();
      // Must start with pg_catalog so a hostile schema cannot shadow built-ins.
      expect(sp!.replace(/\s+/g, '')).toBe('search_path=pg_catalog,public');
    });

    it('is executable by audit_app but not by PUBLIC', async () => {
      const [r] = await asMigrator<{ app_can: boolean; public_can: boolean }>(
        `select has_function_privilege('audit_app', p.oid, 'EXECUTE') as app_can,
                exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                         where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_can
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1`,
        [fn],
      );
      expect(r.app_can).toBe(true);
      expect(r.public_can).toBe(false);
    });
  });
});
