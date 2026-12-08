import { afterAll, describe, expect, it } from 'vitest';
import { asMigrator, closePools, newUuid, runAs } from './setup/db';

/**
 * Whole-schema structural checks for migrations 0021-0034 (Phase 3-7), driven from pg_catalog so a table or function
 * added later is covered automatically. A table with no org_id must be listed in GLOBAL_TABLES on purpose.
 */
afterAll(closePools);

/** Tables with no org_id: reviewed one by one. Each reason is why that is acceptable. */
const GLOBAL_TABLES: Record<string, string> = {
  plans: 'catalog of plans; audit_app may only SELECT active ones',
  live_global_kill: 'platform-wide kill switch; audit_app may only SELECT',
  billing_webhook_events: 'provider events before an org is known; policy deny_app, reachable only via SECURITY DEFINER functions',
  github_webhook_deliveries: 'delivery ids before an org is known; no grants for audit_app',
  organizations: 'the tenant root, keyed by id (tenant_isolation policy is on id = app.current_org_id)',
  status_components: 'public status page, no tenant data; audit_app SELECT only',
  status_incidents: 'public status page, no tenant data',
  status_incident_updates: 'public status page, no tenant data',
  compliance_evidence: 'operator SOC 2 readiness evidence, no tenant data',
  compliance_assessments: 'operator SOC 2 readiness assessments, no tenant data',
  accuracy_runs: 'product-level accuracy measurements of our own detectors on synthetic fixtures, no tenant data; audit_app SELECT only, rows written only by accuracy_record_run (SECURITY DEFINER)',
  users: 'accounts: only through SECURITY DEFINER functions',
  user_mfa: 'only through SECURITY DEFINER functions',
  user_mfa_recovery: 'only through SECURITY DEFINER functions',
  schema_migrations: 'migration bookkeeping; no RLS, no grants for audit_app',
};

/** Phase 3-7 tenant tables where audit_app gets SELECT and INSERT only: history that must never change. */
const APPEND_ONLY = [
  'advisory_signals', 'advisory_check_results', 'advisory_business_rules', 'org_compliance_evidence',
  'ai_annotations', 'ai_feedback', 'ai_triage_runs',
  'github_write_optin_events',
  'live_audit', 'live_audit_targets', 'live_estimates', 'live_gate_acks', 'live_kill_events', 'live_load_results',
  'live_measurements', 'live_pages', 'live_run_results', 'live_verification_attempts',
  'llm_call_debug', 'llm_calls', 'llm_policy_acceptances',
  'notification_events',
  'readiness_policies', 'readiness_verdicts',
  'remediation_approvals', 'remediation_events', 'remediation_pr_status_history',
  'remediation_verification_evidence', 'remediation_verifications',
  'report_pdf_meta',
  'sandbox_g4_acks', 'sandbox_optins', 'sandbox_run_events', 'sandbox_run_results',
  'tenant_key_events', 'usage_events',
];

/** Phase 3-7 tables where audit_app may DELETE (everything else new has no DELETE). */
const DELETE_ALLOWED = ['monitoring_schedules', 'notification_destinations', 'org_roles', 'org_sso_config', 'org_sso_identities', 'tenant_secrets'];

const PHASE37_TENANT = [
  ...APPEND_ONLY,
  'advisory_evidence_items', 'advisory_hypotheses', 'live_org_settings', 'live_run_leases', 'live_targets',
  'monitoring_runs', 'monitoring_schedules', 'notification_deliveries', 'notification_destinations',
  'org_ai_settings', 'org_llm_endpoints', 'org_mfa_policy', 'org_policies', 'org_residency', 'org_roles',
  'org_sso_config', 'org_sso_identities', 'org_subscriptions', 'invoices',
  'remediation_patches', 'remediation_prs', 'support_access_actions', 'support_access_grants',
  'tenant_data_keys', 'tenant_secrets', 'usage_rollups', 'sandbox_runs',
];

interface TableRow { relname: string; rls: boolean; forced: boolean; has_org: boolean }
async function allTables(): Promise<TableRow[]> {
  return asMigrator<TableRow>(
    `select c.relname, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
            exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped) as has_org
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' order by 1`,
  );
}

describe('phase 3-7 schema: every table', () => {
  it('every public table except schema_migrations has ENABLE and FORCE row level security', async () => {
    const bad = (await allTables()).filter((t) => t.relname !== 'schema_migrations' && !(t.rls && t.forced)).map((t) => t.relname);
    expect(bad).toEqual([]);
  });

  it('a table without org_id is in the reviewed GLOBAL_TABLES list, and every listed table really has no org_id', async () => {
    const noOrg = (await allTables()).filter((t) => !t.has_org).map((t) => t.relname).sort();
    expect(noOrg).toEqual(Object.keys(GLOBAL_TABLES).sort());
  });

  it('the new tenant tables listed here all exist and carry org_id', async () => {
    const byName = new Map((await allTables()).map((t) => [t.relname, t]));
    for (const t of new Set(PHASE37_TENANT)) {
      expect(byName.get(t), `${t} missing`).toBeDefined();
      expect(byName.get(t)?.has_org, `${t} org_id`).toBe(true);
    }
  });

  it('every tenant table has audit_app policies whose USING and WITH CHECK are on app.current_org_id', async () => {
    // Tables audit_app cannot touch at all (e.g. sso_login_states: SECURITY DEFINER functions only) need no audit_app policy.
    const noAccess = new Set(
      (
        await asMigrator<{ relname: string }>(
          `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r'
              and not has_any_column_privilege('audit_app', c.oid, 'SELECT,INSERT,UPDATE') and not has_table_privilege('audit_app', c.oid, 'DELETE')`,
        )
      ).map((r) => r.relname),
    );
    expect(noAccess.has('sso_login_states')).toBe(true);
    const tenant = (await allTables()).filter((t) => t.has_org && !noAccess.has(t.relname)).map((t) => t.relname);
    const pols = await asMigrator<{ tbl: string; polname: string; cmd: string; using_expr: string | null; check_expr: string | null; roles: string }>(
      `select c.relname as tbl, p.polname, p.polcmd as cmd,
              pg_get_expr(p.polqual, p.polrelid) as using_expr, pg_get_expr(p.polwithcheck, p.polrelid) as check_expr,
              coalesce((select string_agg(r.rolname, ',') from pg_roles r where r.oid = any (p.polroles)), 'PUBLIC') as roles
         from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'`,
    );
    const problems: string[] = [];
    for (const t of tenant) {
      const mine = pols.filter((p) => p.tbl === t && (p.roles.split(',').includes('audit_app') || p.roles === 'PUBLIC'));
      if (mine.length === 0) {
        problems.push(`${t}: no policy for audit_app`);
        continue;
      }
      for (const p of mine) {
        // polcmd: r select, a insert, w update, d delete, * all.
        const needsUsing = ['r', 'w', 'd', '*'].includes(p.cmd);
        const needsCheck = ['a', 'w', '*'].includes(p.cmd);
        if (needsUsing && !(p.using_expr ?? '').includes('app.current_org_id')) problems.push(`${t}.${p.polname}: USING`);
        if (needsCheck && !(p.check_expr ?? '').includes('app.current_org_id')) problems.push(`${t}.${p.polname}: WITH CHECK`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('organizations (tenant root)', () => {
  it('has a tenant_isolation policy for audit_app on id = app.current_org_id (USING and WITH CHECK)', async () => {
    const [p] = await asMigrator<{ u: string; c: string }>(
      `select pg_get_expr(polqual, polrelid) as u, pg_get_expr(polwithcheck, polrelid) as c from pg_policy
        where polrelid = 'public.organizations'::regclass and polname = 'tenant_isolation'`,
    );
    expect(p.u).toContain('app.current_org_id');
    expect(p.c).toContain('app.current_org_id');
  });
});

describe('phase 3-7 schema: grants', () => {
  it('audit_app never has TRUNCATE, REFERENCES or TRIGGER on any table, and PUBLIC has no table privilege', async () => {
    const rows = await asMigrator<{ relname: string; trunc: boolean; refs: boolean; trig: boolean; pub: number }>(
      `select c.relname,
              has_table_privilege('audit_app', c.oid, 'TRUNCATE') as trunc,
              has_table_privilege('audit_app', c.oid, 'REFERENCES') as refs,
              has_table_privilege('audit_app', c.oid, 'TRIGGER') as trig,
              (select count(*)::int from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where a.grantee = 0) as pub
         from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`,
    );
    expect(rows.filter((r) => r.trunc || r.refs || r.trig || r.pub > 0).map((r) => r.relname)).toEqual([]);
  });

  it('audit_app cannot touch schema_migrations', async () => {
    const [r] = await asMigrator<{ any: boolean }>(
      `select has_table_privilege('audit_app', 'public.schema_migrations', 'SELECT,INSERT,UPDATE,DELETE') as any`,
    );
    expect(r.any).toBe(false);
  });

  it.each(APPEND_ONLY)('%s is append-only for audit_app (SELECT, INSERT; no UPDATE, no DELETE, no column UPDATE)', async (table: string) => {
    const [r] = await asMigrator<Record<string, boolean>>(
      `select has_table_privilege('audit_app', $1, 'SELECT') as sel, has_table_privilege('audit_app', $1, 'INSERT') as ins,
              has_table_privilege('audit_app', $1, 'UPDATE') as upd, has_table_privilege('audit_app', $1, 'DELETE') as del,
              has_any_column_privilege('audit_app', $1, 'UPDATE') as colupd`,
      [`public.${table}`],
    );
    expect(r).toEqual({ sel: true, ins: true, upd: false, del: false, colupd: false });
  });

  it('no Phase 3-7 table other than the reviewed list can be DELETEd by audit_app', async () => {
    const rows = await asMigrator<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relname = any ($1::text[]) and has_table_privilege('audit_app', c.oid, 'DELETE')`,
      [PHASE37_TENANT],
    );
    expect(rows.map((r) => r.relname).sort()).toEqual([...DELETE_ALLOWED].sort());
  });

  it('audit_app has no write privilege on the read-only global tables and none of any kind on the webhook, SSO and account tables', async () => {
    for (const t of ['plans', 'live_global_kill', 'status_components', 'accuracy_runs']) {
      const [r] = await asMigrator<Record<string, boolean>>(
        `select has_table_privilege('audit_app', $1, 'SELECT') as sel, has_any_column_privilege('audit_app', $1, 'INSERT,UPDATE') as w,
                has_table_privilege('audit_app', $1, 'DELETE') as del`,
        [`public.${t}`],
      );
      expect(r, t).toEqual({ sel: true, w: false, del: false });
    }
    for (const t of ['billing_webhook_events', 'github_webhook_deliveries', 'sso_login_states', 'users', 'user_mfa', 'user_mfa_recovery']) {
      const [r] = await asMigrator<{ any: boolean }>(
        `select has_any_column_privilege('audit_app', $1, 'SELECT,INSERT,UPDATE') or has_table_privilege('audit_app', $1, 'DELETE') as any`,
        [`public.${t}`],
      );
      expect(r.any, t).toBe(false);
    }
  });
});

describe('phase 3-7 schema: functions', () => {
  interface Fn { proname: string; args: string; secdef: boolean; config: string[] | null; is_trigger: boolean; pub_exec: boolean; app_exec: boolean }
  const fns = (): Promise<Fn[]> =>
    asMigrator<Fn>(
      `select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as secdef, p.proconfig as config,
              p.prorettype = 'trigger'::regtype as is_trigger,
              exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub_exec,
              has_function_privilege('audit_app', p.oid, 'EXECUTE') as app_exec
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prokind = 'f'
          and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
        order by 1`,
    );

  it('no function is executable by PUBLIC', async () => {
    expect((await fns()).filter((f) => f.pub_exec).map((f) => `${f.proname}(${f.args})`)).toEqual([]);
  });

  it('every SECURITY DEFINER function has a fixed search_path that starts with pg_catalog or ends with pg_temp', async () => {
    const bad = (await fns())
      .filter((f) => f.secdef)
      .filter((f) => {
        const sp = (f.config ?? []).find((c) => c.startsWith('search_path='));
        if (!sp) return true;
        const v = sp.slice('search_path='.length).replace(/"/g, '').replace(/\s/g, '');
        return !(v.startsWith('pg_catalog') || v.endsWith('pg_temp'));
      })
      .map((f) => `${f.proname}(${f.args})`);
    expect(bad).toEqual([]);
  });

  it('every non-trigger function is executable by audit_app (default privileges revoke PUBLIC, so a missing GRANT is a runtime 42501)', async () => {
    expect((await fns()).filter((f) => !f.is_trigger && !f.app_exec).map((f) => `${f.proname}(${f.args})`)).toEqual([]);
  });

  it('SECURITY DEFINER functions are owned by audit_migrator', async () => {
    const rows = await asMigrator<{ proname: string; owner: string }>(
      `select p.proname, pg_get_userbyid(p.proowner) as owner from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prosecdef and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`,
    );
    expect(rows.filter((r) => r.owner !== 'audit_migrator')).toEqual([]);
  });

  it.each([
    'billing_claim_webhook_event', 'billing_resolve_org', 'monitoring_claim_due', 'notification_claim_due',
    'sso_complete_login', 'sso_state_consume', 'support_access_authorize', 'live_kill_leases', 'live_set_global_kill',
    'accuracy_record_run', 'llm_debug_purge', 'crypto_keys_orgs_dek_due', 'crypto_keys_orgs_needing_rewrap', 'org_member_directory', 'support_read_audit_log',
  ])('%s exists, is SECURITY DEFINER, and is callable by audit_app but not PUBLIC', async (name: string) => {
    const all = (await fns()).filter((f) => f.proname === name);
    expect(all.length, `${name} missing`).toBeGreaterThan(0);
    for (const f of all) {
      expect(f.secdef).toBe(true);
      expect(f.app_exec).toBe(true);
      expect(f.pub_exec).toBe(false);
    }
  });
});

describe('phase 3-7 schema: append-only triggers (history cannot be rewritten even by the owner role)', () => {
  it.each([
    ['support_access_actions', 'UPDATE'], ['support_access_actions', 'DELETE'],
    ['accuracy_runs', 'UPDATE'], ['accuracy_runs', 'DELETE'],
  ])('%s has a BEFORE %s row trigger', async (table: string, op: string) => {
    const trg = await asMigrator<{ tgtype: number }>(
      `select tgtype::int as tgtype from pg_trigger where tgrelid = $1::regclass and not tgisinternal and tgenabled <> 'D'`,
      [`public.${table}`],
    );
    // tgtype bits: 1 ROW, 2 BEFORE, 4 INSERT, 8 DELETE, 16 UPDATE.
    const bit = op === 'UPDATE' ? 16 : 8;
    expect(trg.some((t) => (t.tgtype & bit) === bit && (t.tgtype & 2) === 2), `${table}: BEFORE ${op} trigger`).toBe(true);
  });
});

describe('phase 3-7 schema: behaviour of the runtime role on every selectable tenant table', () => {
  it('with no tenant context, or a random org, audit_app sees zero rows in every tenant table; with a real org it never sees a foreign row', async () => {
    const tables = await asMigrator<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('audit_app', c.oid, 'SELECT')
          and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped)`,
    );
    expect(tables.length).toBeGreaterThan(60);
    const [anyOrg] = await asMigrator<{ id: string }>('select id from organizations order by created_at limit 1');
    const randomOrg = newUuid();
    const leaks: string[] = [];
    for (const { relname } of tables) {
      const none = await runAs(null, null, `select count(*)::int as n from "${relname}"`);
      if (none.error || (none.rows[0]?.n as number) !== 0) leaks.push(`${relname}: no context -> ${none.error?.message ?? none.rows[0]?.n}`);
      const rnd = await runAs(randomOrg, null, `select count(*)::int as n from "${relname}"`);
      if (rnd.error || (rnd.rows[0]?.n as number) !== 0) leaks.push(`${relname}: random org -> ${rnd.error?.message ?? rnd.rows[0]?.n}`);
      if (anyOrg) {
        const foreign = await runAs(anyOrg.id, null, `select count(*)::int as n from "${relname}" where org_id <> $1::uuid`, [anyOrg.id]);
        if (foreign.error || (foreign.rows[0]?.n as number) !== 0) leaks.push(`${relname}: foreign rows visible -> ${foreign.error?.message ?? foreign.rows[0]?.n}`);
      }
    }
    expect(leaks).toEqual([]);
  });
});
