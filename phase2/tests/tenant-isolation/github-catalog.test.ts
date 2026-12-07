import { afterAll, describe, expect, it } from 'vitest';
import { asMigrator, closePools } from './setup/db';

/**
 * Structural checks (pg_catalog) for migration 0016 (GitHub). Same style as catalog.test.ts.
 * Covers: forced RLS + tenant policy shape on the two tenant tables, the parent-visibility trigger,
 * the webhook-delivery table having NO privileges for audit_app, the two SECURITY DEFINER functions,
 * and that 0016 did not widen the snapshots grants set by 0006/0012.
 */
afterAll(closePools);

const TENANT_TABLES = ['github_installations', 'github_repos'];

describe('github tenant tables: row-level security', () => {
  it.each(TENANT_TABLES)('%s has an org_id column, forced RLS and a policy with USING and WITH CHECK on app.current_org_id', async (table: string) => {
    const cols = await asMigrator<{ attname: string }>(
      `select attname from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped`,
      [`public.${table}`],
    );
    expect(cols.map((c) => c.attname), `${table} must carry org_id`).toContain('org_id');

    const [t] = await asMigrator<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      'select relrowsecurity, relforcerowsecurity from pg_class where oid = $1::regclass',
      [`public.${table}`],
    );
    expect(t.relrowsecurity, 'ENABLE ROW LEVEL SECURITY').toBe(true);
    expect(t.relforcerowsecurity, 'FORCE ROW LEVEL SECURITY').toBe(true);

    const pols = await asMigrator<{ polname: string; using_expr: string | null; check_expr: string | null; roles: string }>(
      `select p.polname,
              pg_get_expr(p.polqual, p.polrelid)      as using_expr,
              pg_get_expr(p.polwithcheck, p.polrelid) as check_expr,
              coalesce((select string_agg(r.rolname, ',') from pg_roles r where r.oid = any (p.polroles)), 'PUBLIC') as roles
         from pg_policy p where p.polrelid = $1::regclass`,
      [`public.${table}`],
    );
    // Only policies that apply to the runtime role matter (the owner's migrator_all policy is deliberately open).
    const appPolicies = pols.filter((p) => p.roles.split(',').includes('audit_app') || p.roles === 'PUBLIC');
    expect(appPolicies.length, `${table}: no policy applies to audit_app`).toBeGreaterThan(0);
    for (const p of appPolicies) {
      expect(p.using_expr ?? '', `${p.polname} USING`).toContain('app.current_org_id');
      expect(p.check_expr ?? '', `${p.polname} WITH CHECK`).toContain('app.current_org_id');
    }
  });

  it.each(TENANT_TABLES)('%s: audit_app has SELECT and INSERT, never TRUNCATE', async (table: string) => {
    const [r] = await asMigrator<Record<string, boolean>>(
      `select has_table_privilege('audit_app', $1, 'SELECT')   as sel,
              has_table_privilege('audit_app', $1, 'INSERT')   as ins,
              has_table_privilege('audit_app', $1, 'TRUNCATE') as trunc`,
      [`public.${table}`],
    );
    expect(r).toEqual({ sel: true, ins: true, trunc: false });
    // UPDATE/DELETE are intentionally not asserted: the contract does not say whether unlinking deletes rows
    // or sets suspended_at. Tighten here once 0016 is written (prefer no DELETE, as for every other tenant table).
  });

  it('github_repos has an enabled BEFORE INSERT row trigger (the parent installation must be visible in the same org)', async () => {
    const t = await asMigrator<{ tgname: string; tgtype: number; tgenabled: string }>(
      `select tgname, tgtype::int as tgtype, tgenabled from pg_trigger
        where tgrelid = 'public.github_repos'::regclass and not tgisinternal`,
    );
    // tgtype bits: 1 = ROW, 2 = BEFORE, 4 = INSERT.
    const guard = t.filter((x) => (x.tgtype & 7) === 7 && x.tgenabled !== 'D');
    expect(guard.length, 'no BEFORE INSERT FOR EACH ROW trigger on github_repos').toBeGreaterThan(0);
  });

  it('installation_id is unique per org (unique index covers org_id and installation_id)', async () => {
    const idx = await asMigrator<{ def: string }>(
      `select pg_get_indexdef(i.indexrelid) as def from pg_index i
        where i.indrelid = 'public.github_installations'::regclass and i.indisunique`,
    );
    expect(idx.some((r) => r.def.includes('org_id') && r.def.includes('installation_id')), 'UNIQUE (org_id, installation_id)').toBe(true);
  });

  it('github_repos is unique per (org_id, github_repo_id)', async () => {
    const idx = await asMigrator<{ def: string }>(
      `select pg_get_indexdef(i.indexrelid) as def from pg_index i
        where i.indrelid = 'public.github_repos'::regclass and i.indisunique`,
    );
    expect(idx.some((r) => r.def.includes('org_id') && r.def.includes('github_repo_id')), 'UNIQUE (org_id, github_repo_id)').toBe(true);
  });
});

describe('github_webhook_deliveries: reachable only through the SECURITY DEFINER functions', () => {
  it('audit_app has no table-level or column-level privilege of any kind', async () => {
    const [r] = await asMigrator<Record<string, boolean>>(
      `select has_table_privilege('audit_app', 'public.github_webhook_deliveries', 'SELECT')     as sel,
              has_table_privilege('audit_app', 'public.github_webhook_deliveries', 'INSERT')     as ins,
              has_table_privilege('audit_app', 'public.github_webhook_deliveries', 'UPDATE')     as upd,
              has_table_privilege('audit_app', 'public.github_webhook_deliveries', 'DELETE')     as del,
              has_table_privilege('audit_app', 'public.github_webhook_deliveries', 'TRUNCATE')   as trunc,
              has_any_column_privilege('audit_app', 'public.github_webhook_deliveries', 'SELECT') as colsel,
              has_any_column_privilege('audit_app', 'public.github_webhook_deliveries', 'INSERT') as colins,
              has_any_column_privilege('audit_app', 'public.github_webhook_deliveries', 'UPDATE') as colupd`,
    );
    for (const [k, v] of Object.entries(r)) expect(v, `github_webhook_deliveries ${k}`).toBe(false);
  });

  it('PUBLIC has no privilege on the table either (it would flow through to audit_app)', async () => {
    const rows = await asMigrator<{ privilege_type: string }>(
      `select a.privilege_type
         from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
        where c.oid = 'public.github_webhook_deliveries'::regclass and a.grantee = 0`,
    );
    expect(rows.map((r) => r.privilege_type)).toEqual([]);
  });

  it('has no org_id column (the webhook arrives before any org is known)', async () => {
    const cols = await asMigrator<{ attname: string }>(
      `select attname from pg_attribute where attrelid = 'public.github_webhook_deliveries'::regclass and attnum > 0 and not attisdropped`,
    );
    const names = cols.map((c) => c.attname);
    expect(names).toContain('delivery_id');
    expect(names).not.toContain('org_id');
  });
});

describe.each([
  { fn: 'github_webhook_seen', args: 'p_delivery_id text', result: 'boolean' },
  { fn: 'github_webhook_find_org', args: 'p_installation_id bigint', result: 'TABLE(org_id uuid, installation_row_id uuid)' },
])('function $fn', ({ fn, args, result }) => {
  it('exists exactly once with the contract signature', async () => {
    const rows = await asMigrator<{ args: string; result: string }>(
      `select pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as result
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = $1`,
      [fn],
    );
    expect(rows, `${fn} must exist exactly once (no overloads)`).toHaveLength(1);
    // Argument NAMES (p_...) are part of the contract; the result text is Postgres' own rendering.
    expect(rows[0].args.replace(/\s+/g, ' ')).toBe(args);
    expect(rows[0].result.replace(/\s+/g, ' ')).toBe(result);
  });

  it('is SECURITY DEFINER, owned by audit_migrator, with a fixed search_path that starts with pg_catalog', async () => {
    const [r] = await asMigrator<{ prosecdef: boolean; owner: string; proconfig: string[] | null }>(
      `select p.prosecdef, pg_get_userbyid(p.proowner) as owner, p.proconfig
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = $1`,
      [fn],
    );
    expect(r, `${fn} must exist`).toBeDefined();
    expect(r.prosecdef).toBe(true);
    expect(r.owner).toBe('audit_migrator');
    const sp = (r.proconfig ?? []).find((c) => c.startsWith('search_path='));
    expect(sp, 'search_path must be pinned in the function definition').toBeDefined();
    // pg_catalog first so a hostile schema cannot shadow built-ins (same rule as the auth_* functions).
    expect(sp!.replace(/\s+/g, '')).toMatch(/^search_path=pg_catalog(,|$)/);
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

describe('0016 column additions on existing tables', () => {
  const cols = async (table: string) =>
    (
      await asMigrator<{ attname: string }>(
        `select attname from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped`,
        [`public.${table}`],
      )
    ).map((c) => c.attname);

  it('projects has github_repo_row_id, auto_sync and default_branch', async () => {
    const c = await cols('projects');
    for (const n of ['github_repo_row_id', 'auto_sync', 'default_branch']) expect(c, n).toContain(n);
  });

  it('snapshots has commit_sha, branch, history_object_key and history_commit_count', async () => {
    const c = await cols('snapshots');
    for (const n of ['commit_sha', 'branch', 'history_object_key', 'history_commit_count']) expect(c, n).toContain(n);
  });

  it('snapshots.commit_sha has a CHECK constraint that mentions commit_sha', async () => {
    const rows = await asMigrator<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint
        where conrelid = 'public.snapshots'::regclass and contype = 'c'`,
    );
    expect(rows.some((r) => r.def.includes('commit_sha')), 'CHECK on snapshots.commit_sha').toBe(true);
  });

  it('projects.auto_sync defaults to false', async () => {
    const [r] = await asMigrator<{ def: string | null; notnull: boolean }>(
      `select pg_get_expr(d.adbin, d.adrelid) as def, a.attnotnull as notnull
         from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = 'public.projects'::regclass and a.attname = 'auto_sync'`,
    );
    expect(r.def).toBe('false');
  });

  it('snapshots stays immutable: audit_app has no UPDATE except the single column object_deleted_at (0012)', async () => {
    const [r] = await asMigrator<Record<string, boolean>>(
      `select has_table_privilege('audit_app', 'public.snapshots', 'UPDATE') as upd,
              has_table_privilege('audit_app', 'public.snapshots', 'DELETE') as del`,
    );
    expect(r).toEqual({ upd: false, del: false });
    const upd = await asMigrator<{ attname: string }>(
      `select a.attname from pg_attribute a
        where a.attrelid = 'public.snapshots'::regclass and a.attnum > 0 and not a.attisdropped
          and has_column_privilege('audit_app', a.attrelid, a.attnum, 'UPDATE')
        order by a.attname`,
    );
    // The pinned commit, branch and history columns must never become editable after ingestion.
    expect(upd.map((c) => c.attname)).toEqual(['object_deleted_at']);
  });
});
