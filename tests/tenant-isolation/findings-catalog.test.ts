import { afterAll, describe, expect, it } from 'vitest';
import { asMigrator, closePools } from './setup/db';

/**
 * Sprint 6 (migration 0010) structural checks for the findings engine.
 * Separate from catalog.test.ts so parallel workstreams do not edit the same file.
 * (The generic "every table with org_id has forced RLS" loop in catalog.test.ts also covers these tables.)
 */
afterAll(closePools);

const TABLES = ['findings', 'finding_occurrences', 'finding_events'];

describe.each(TABLES)('findings engine table %s', (table: string) => {
  it('has org_id, forced RLS, and an audit_app policy with USING and WITH CHECK on app.current_org_id', async () => {
    const cols = await asMigrator<{ attname: string; attnotnull: boolean }>(
      `select attname, attnotnull from pg_attribute
        where attrelid = $1::regclass and attname = 'org_id' and attnum > 0 and not attisdropped`,
      [`public.${table}`],
    );
    expect(cols.length, `${table}.org_id`).toBe(1);
    expect(cols[0].attnotnull, `${table}.org_id must be NOT NULL`).toBe(true);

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
    const appPolicies = pols.filter((p) => p.roles.split(',').includes('audit_app') || p.roles === 'PUBLIC');
    expect(appPolicies.length, `${table}: no policy applies to audit_app`).toBeGreaterThan(0);
    for (const p of appPolicies) {
      expect(p.using_expr ?? '', `${p.polname} USING`).toContain('app.current_org_id');
      expect(p.check_expr ?? '', `${p.polname} WITH CHECK`).toContain('app.current_org_id');
    }
  });

  it('audit_app has SELECT and INSERT but never DELETE or TRUNCATE (no DELETE anywhere)', async () => {
    const [r] = await asMigrator<Record<string, boolean>>(
      `select has_table_privilege('audit_app', $1, 'SELECT')   as sel,
              has_table_privilege('audit_app', $1, 'INSERT')   as ins,
              has_table_privilege('audit_app', $1, 'DELETE')   as del,
              has_table_privilege('audit_app', $1, 'TRUNCATE') as trunc`,
      [`public.${table}`],
    );
    expect(r).toEqual({ sel: true, ins: true, del: false, trunc: false });
  });

  it('has an enabled BEFORE INSERT row trigger (parent rows must be visible in the same org)', async () => {
    const t = await asMigrator<{ tgname: string; tgtype: number; tgenabled: string }>(
      `select tgname, tgtype::int as tgtype, tgenabled from pg_trigger
        where tgrelid = $1::regclass and not tgisinternal`,
      [`public.${table}`],
    );
    // tgtype bits: 1 = ROW, 2 = BEFORE, 4 = INSERT.
    const guard = t.filter((x) => (x.tgtype & 7) === 7 && x.tgenabled !== 'D');
    expect(guard.length, `${table}: no BEFORE INSERT FOR EACH ROW trigger`).toBeGreaterThan(0);
  });
});

describe('finding_events is append-only', () => {
  it('audit_app has no UPDATE at table or column level', async () => {
    const [r] = await asMigrator<Record<string, boolean>>(`
      select has_table_privilege('audit_app', 'public.finding_events', 'UPDATE') as upd,
             has_any_column_privilege('audit_app', 'public.finding_events', 'UPDATE') as colupd`);
    expect(r).toEqual({ upd: false, colupd: false });
  });
});

describe('findings guard trigger and keys', () => {
  it('findings: audit_app can UPDATE (status lifecycle), at table or column level', async () => {
    const [r] = await asMigrator<{ colupd: boolean }>(
      "select has_any_column_privilege('audit_app', 'public.findings', 'UPDATE') as colupd",
    );
    expect(r.colupd).toBe(true);
  });

  it('findings has an enabled BEFORE UPDATE FOR EACH ROW guard trigger', async () => {
    const t = await asMigrator<{ tgname: string; tgtype: number; tgenabled: string }>(
      `select tgname, tgtype::int as tgtype, tgenabled from pg_trigger
        where tgrelid = 'public.findings'::regclass and not tgisinternal`,
    );
    // tgtype bits: 1 = ROW, 2 = BEFORE, 16 = UPDATE.
    const guard = t.filter((x) => (x.tgtype & 19) === 19 && x.tgenabled !== 'D');
    expect(guard.length, 'findings: no BEFORE UPDATE FOR EACH ROW trigger').toBeGreaterThan(0);
  });

  it('findings has a UNIQUE index on (project_id, fingerprint)', async () => {
    const rows = await asMigrator<{ def: string }>(
      `select pg_get_indexdef(i.indexrelid) as def
         from pg_index i
        where i.indrelid = 'public.findings'::regclass and i.indisunique`,
    );
    const hit = rows.some((r) => /\(\s*project_id\s*,\s*fingerprint\s*\)/.test(r.def));
    expect(hit, `unique indexes: ${rows.map((r) => r.def).join(' | ')}`).toBe(true);
  });

  it('finding_occurrences has a UNIQUE index on (finding_id, audit_id)', async () => {
    const rows = await asMigrator<{ def: string }>(
      `select pg_get_indexdef(i.indexrelid) as def
         from pg_index i
        where i.indrelid = 'public.finding_occurrences'::regclass and i.indisunique`,
    );
    const hit = rows.some((r) => /\(\s*finding_id\s*,\s*audit_id\s*\)/.test(r.def));
    expect(hit, `unique indexes: ${rows.map((r) => r.def).join(' | ')}`).toBe(true);
  });

  it('findings.status has a CHECK limited to the six lifecycle states', async () => {
    const rows = await asMigrator<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint
        where conrelid = 'public.findings'::regclass and contype = 'c'`,
    );
    const def = rows.map((r) => r.def).find((d) => d.includes('status'));
    expect(def, 'status CHECK').toBeDefined();
    for (const s of ['open', 'acknowledged', 'accepted_risk', 'false_positive', 'verified_resolved', 'reopened']) {
      expect(def, s).toContain(`'${s}'`);
    }
  });

  it('findings has the contract columns', async () => {
    const rows = await asMigrator<{ attname: string }>(
      `select attname from pg_attribute
        where attrelid = 'public.findings'::regclass and attnum > 0 and not attisdropped`,
    );
    const cols = rows.map((r) => r.attname);
    for (const c of [
      'org_id', 'project_id', 'fingerprint', 'module_id', 'rule_id', 'title', 'description', 'severity', 'severity_basis',
      'confidence', 'status', 'first_seen_audit_id', 'last_seen_audit_id', 'first_detected_at', 'last_detected_at',
      'reopen_count', 'standards', 'cwe', 'package_ecosystem', 'package_name', 'installed_version', 'fixed_version',
      'file_path', 'line', 'accepted_until',
    ]) {
      expect(cols, c).toContain(c);
    }
  });
});
