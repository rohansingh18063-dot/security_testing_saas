import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asMigrator, closePools, migratorPool, newUuid, runAs, seedOrg, type Outcome, type SeededOrg } from './setup/db';

/**
 * Migration 0035 (github_install_state_nonces, github_installation_proofs) and 0036 (retention_list_due_orgs).
 * Structure from pg_catalog plus behaviour as audit_app. Assertions only tighten isolation expectations.
 */
let A: SeededOrg;
let B: SeededOrg;
let aProofId: string;

const TABLES = ['github_install_state_nonces', 'github_installation_proofs'];
const blocked = (o: Outcome): boolean => o.error !== undefined || o.rowCount === 0;

async function seed(org: SeededOrg, tag: string): Promise<string> {
  const c = await migratorPool.connect();
  try {
    await c.query('BEGIN');
    await c.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [org.orgId, org.userId]);
    await c.query('insert into github_install_state_nonces (nonce, org_id, user_id) values ($1,$2,$3)', [`nonce-${tag}-${org.orgId}`, org.orgId, org.userId]);
    const r = await c.query(
      `insert into github_installation_proofs (org_id, installation_id, linked_by_user_id, github_user_id, github_login, state_nonce)
       values ($1, 4242, $2, 77, 'proof-user', $3) returning id`,
      [org.orgId, org.userId, `nonce-${tag}-${org.orgId}`],
    );
    await c.query('COMMIT');
    return r.rows[0].id as string;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  A = await seedOrg('gpa');
  B = await seedOrg('gpb');
  aProofId = await seed(A, 'a');
  await seed(B, 'b');
});
afterAll(closePools);

describe('0035 structure', () => {
  it.each(TABLES)('%s: ENABLE + FORCE RLS, audit_app tenant policy with USING and WITH CHECK, no PUBLIC grant, no TRUNCATE', async (table) => {
    const [t] = await asMigrator<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      'select relrowsecurity, relforcerowsecurity from pg_class where oid = $1::regclass',
      [`public.${table}`],
    );
    expect(t.relrowsecurity).toBe(true);
    expect(t.relforcerowsecurity).toBe(true);
    const pols = await asMigrator<{ using_expr: string | null; check_expr: string | null; roles: string }>(
      `select pg_get_expr(p.polqual, p.polrelid) as using_expr, pg_get_expr(p.polwithcheck, p.polrelid) as check_expr,
              coalesce((select string_agg(r.rolname, ',') from pg_roles r where r.oid = any (p.polroles)), 'PUBLIC') as roles
         from pg_policy p where p.polrelid = $1::regclass`,
      [`public.${table}`],
    );
    const app = pols.filter((p) => p.roles.split(',').includes('audit_app') || p.roles === 'PUBLIC');
    expect(app.length).toBeGreaterThan(0);
    for (const p of app) {
      expect(p.using_expr ?? '').toContain('app.current_org_id');
      expect(p.check_expr ?? '').toContain('app.current_org_id');
    }
    const [g] = await asMigrator<{ trunc: boolean; pub: boolean }>(
      `select has_table_privilege('audit_app', $1, 'TRUNCATE') as trunc,
              (select count(*) > 0 from information_schema.role_table_grants where table_name = $2 and grantee = 'PUBLIC') as pub`,
      [`public.${table}`, table],
    );
    expect(g.trunc).toBe(false);
    expect(g.pub).toBe(false);
  });

  it.each(TABLES)('%s is append-only for audit_app: SELECT and INSERT only, no UPDATE, DELETE or column UPDATE', async (table) => {
    const [g] = await asMigrator<Record<string, boolean>>(
      `select has_table_privilege('audit_app', $1, 'SELECT') sel, has_table_privilege('audit_app', $1, 'INSERT') ins,
              has_table_privilege('audit_app', $1, 'UPDATE') upd, has_table_privilege('audit_app', $1, 'DELETE') del`,
      [`public.${table}`],
    );
    expect(g).toEqual({ sel: true, ins: true, upd: false, del: false });
    const cols = await asMigrator(
      `select column_name from information_schema.column_privileges where grantee = 'audit_app' and privilege_type in ('UPDATE','DELETE') and table_name = $1`,
      [table],
    );
    expect(cols).toEqual([]);
  });

  it('github_installation_proofs has no foreign key to the installation row (evidence survives an unlink)', async () => {
    const fks = await asMigrator<{ ref: string }>(
      `select confrelid::regclass::text as ref from pg_constraint where conrelid = 'public.github_installation_proofs'::regclass and contype = 'f'`,
    );
    expect(fks.map((f) => f.ref)).toEqual(['organizations']);
  });
});

describe('0035 behaviour as audit_app', () => {
  it('sees only its own proofs and nonces', async () => {
    for (const t of TABLES) {
      const own = await runAs(A.orgId, A.userId, `select org_id from ${t}`);
      expect(own.error).toBeUndefined();
      expect(own.rowCount).toBeGreaterThan(0);
      expect(own.rows.every((r) => r.org_id === A.orgId)).toBe(true);
    }
  });

  it('sees nothing without a tenant context and cannot read the other org by id', async () => {
    expect(blocked(await runAs(null, null, 'select 1 from github_installation_proofs'))).toBe(true);
    expect(blocked(await runAs(B.orgId, B.userId, 'select 1 from github_installation_proofs where id = $1', [aProofId]))).toBe(true);
  });

  it('cannot insert a row for another org (WITH CHECK)', async () => {
    const r = await runAs(
      A.orgId, A.userId,
      `insert into github_installation_proofs (org_id, installation_id, linked_by_user_id, github_user_id, github_login, state_nonce)
       values ($1, 1, $2, 1, 'x', 'forged-nonce-0001')`,
      [B.orgId, A.userId],
    );
    expect(r.error?.code).toBe('42501');
    const n = await runAs(A.orgId, A.userId, `insert into github_install_state_nonces (nonce, org_id, user_id) values ('forged-nonce-0002', $1, $2)`, [B.orgId, A.userId]);
    expect(n.error?.code).toBe('42501');
  });

  it('cannot UPDATE or DELETE its own evidence', async () => {
    for (const sql of [
      `update github_installation_proofs set github_login = 'tampered'`,
      `delete from github_installation_proofs`,
      `update github_install_state_nonces set used_at = now()`,
      `delete from github_install_state_nonces`,
    ]) {
      const r = await runAs(A.orgId, A.userId, sql);
      expect(r.error?.code, sql).toBe('42501');
    }
  });

  it('a state nonce is single use (primary key) and one nonce backs at most one proof (unique)', async () => {
    const dupNonce = await runAs(A.orgId, A.userId, `insert into github_install_state_nonces (nonce, org_id, user_id) values ($1, $2, $3)`, [`nonce-a-${A.orgId}`, A.orgId, A.userId]);
    expect(dupNonce.error?.code).toBe('23505');
    const dupProof = await runAs(
      A.orgId, A.userId,
      `insert into github_installation_proofs (org_id, installation_id, linked_by_user_id, github_user_id, github_login, state_nonce)
       values ($1, 4243, $2, 77, 'proof-user', $3)`,
      [A.orgId, A.userId, `nonce-a-${A.orgId}`],
    );
    expect(dupProof.error?.code).toBe('23505');
  });

  it('rejects out-of-range values (CHECK constraints)', async () => {
    const r = await runAs(
      A.orgId, A.userId,
      `insert into github_installation_proofs (org_id, installation_id, linked_by_user_id, github_user_id, github_login, state_nonce)
       values ($1, 0, $2, 77, 'x', 'check-nonce-0001')`,
      [A.orgId, A.userId],
    );
    expect(r.error?.code).toBe('23514');
  });
});

describe('0036 retention_list_due_orgs', () => {
  it('is SECURITY DEFINER with a fixed search_path starting at pg_catalog, owned by audit_migrator', async () => {
    const [f] = await asMigrator<{ prosecdef: boolean; provolatile: string; owner: string; proconfig: string[] | null }>(
      `select p.prosecdef, p.provolatile, r.rolname as owner, p.proconfig
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_roles r on r.oid = p.proowner
        where n.nspname = 'public' and p.proname = 'retention_list_due_orgs'`,
    );
    expect(f.prosecdef).toBe(true);
    expect(f.provolatile).toBe('s');
    expect(f.owner).toBe('audit_migrator');
    expect((f.proconfig ?? []).join(' ')).toMatch(/search_path=pg_catalog, public/);
  });

  it('EXECUTE is granted to audit_app only: not PUBLIC, not an arbitrary role', async () => {
    const [r] = await asMigrator<{ app_can: boolean; public_can: boolean; acl: string | null }>(
      `select has_function_privilege('audit_app', p.oid, 'EXECUTE') as app_can,
              coalesce((select bool_or(a.grantee = 0) from aclexplode(p.proacl) a where a.privilege_type = 'EXECUTE'), false) as public_can,
              p.proacl::text as acl
         from pg_proc p where p.proname = 'retention_list_due_orgs' and p.pronamespace = 'public'::regnamespace`,
    );
    expect(r.app_can).toBe(true);
    expect(r.public_can).toBe(false);
    expect(r.acl).not.toBeNull(); // NULL would mean the default PUBLIC grant
    const grantees = await asMigrator<{ grantee: string }>(
      `select coalesce(nullif(a.grantee, 0)::regrole::text, 'PUBLIC') as grantee
         from pg_proc p, aclexplode(p.proacl) a
        where p.proname = 'retention_list_due_orgs' and p.pronamespace = 'public'::regnamespace and a.privilege_type = 'EXECUTE'`,
    );
    expect(grantees.map((g) => g.grantee).sort()).toEqual(['audit_app', 'audit_migrator']);
  });

  it('returns only (org_id, retention_days, due_projects): no names, keys or other columns', async () => {
    const cols = await asMigrator<{ attname: string }>(
      `select unnest(p.proargnames) as attname from pg_proc p where p.proname = 'retention_list_due_orgs' and p.pronamespace = 'public'::regnamespace`,
    );
    expect(cols.map((c) => c.attname)).toEqual(['p_limit', 'org_id', 'retention_days', 'due_projects']);
  });

  it('as audit_app, with no tenant context, lists an org whose source is past retention and not orgs with fresh source', async () => {
    const C = await seedOrg('gpc');
    const c = await migratorPool.connect();
    try {
      await c.query('BEGIN');
      await c.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [C.orgId, C.userId]);
      const p = await c.query(
        "insert into projects (org_id, name, source_type, created_by) values ($1, $2, 'zip', $3) returning id",
        [C.orgId, `old-source-${newUuid().slice(0, 8)}`, C.userId],
      );
      await c.query(
        `insert into uploads (org_id, project_id, created_by, status, original_filename, size_bytes, object_key, created_at)
         values ($1::uuid, $2, $3, 'uploaded', 'old.zip', 10, 'tenants/' || $1::uuid::text || '/uploads/old-' || $4::text || '.zip', now() - interval '60 days')`,
        [C.orgId, p.rows[0].id, C.userId, newUuid()],
      );
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
    const r = await runAs(null, null, 'select org_id, retention_days, due_projects from retention_list_due_orgs(1000)');
    expect(r.error, r.error?.message).toBeUndefined();
    for (const row of r.rows) {
      expect(Object.keys(row).sort()).toEqual(['due_projects', 'org_id', 'retention_days']);
    }
    const mine = r.rows.find((row) => row.org_id === C.orgId);
    expect(mine, 'org with a 60 day old upload and the default 30 day retention is listed').toBeDefined();
    expect(Number(mine!.due_projects)).toBeGreaterThanOrEqual(1);
    expect(Number(mine!.retention_days)).toBe(30);
    expect(r.rows.some((row) => row.org_id === A.orgId || row.org_id === B.orgId)).toBe(false);
  });

  it('clamps p_limit to 1..1000 and tolerates NULL', async () => {
    const one = await runAs(null, null, 'select count(*)::int as n from retention_list_due_orgs(0)');
    expect(one.error).toBeUndefined();
    expect(Number(one.rows[0]!.n)).toBeLessThanOrEqual(1);
    const nul = await runAs(null, null, 'select count(*)::int as n from retention_list_due_orgs(NULL)');
    expect(nul.error).toBeUndefined();
  });

  it('a role without the grant cannot execute it', async () => {
    const [r] = await asMigrator<{ ok: boolean }>(
      `select has_function_privilege($1::regrole, 'public.retention_list_due_orgs(integer)', 'EXECUTE') as ok`,
      ['pg_monitor'],
    );
    expect(r.ok).toBe(false);
  });
});
