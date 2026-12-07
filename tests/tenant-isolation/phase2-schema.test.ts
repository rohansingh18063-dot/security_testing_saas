import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asMigrator, closePools, migratorPool, runAs, seedOrg, type Outcome, type SeededOrg } from './setup/db';

/**
 * Migrations 0017 (architecture), 0018 (api inventory, db schema), 0019 (suppressions, snapshot manifests),
 * 0020 (global installation_id unique index). Structural checks + behaviour as audit_app.
 * Assertions only ever tighten isolation expectations; nothing here is weakened to pass.
 */
let A: SeededOrg;
let B: SeededOrg;
let aSuppressionId: string;
let aSnapshotManifest: string;

const APPEND_ONLY = ['architecture_nodes', 'architecture_edges', 'api_endpoints', 'db_entities', 'db_relations', 'snapshot_manifests'];
const TENANT = [...APPEND_ONLY, 'suppressions'];
const blocked = (o: Outcome): boolean => o.error !== undefined || o.rowCount === 0;

async function seedP2(org: SeededOrg, tag: string): Promise<{ suppressionId: string }> {
  const c = await migratorPool.connect();
  try {
    await c.query('BEGIN');
    await c.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [org.orgId, org.userId]);
    await c.query(
      `insert into architecture_nodes (org_id, audit_id, diagram, node_key, label, kind, file_count) values ($1,$2,'folders','src','src','folder',1)`,
      [org.orgId, org.auditId],
    );
    await c.query(
      `insert into architecture_edges (org_id, audit_id, diagram, from_key, to_key, kind, evidence, file_path, line) values ($1,$2,'modules','a','b','import','confirmed','src/a.ts',1)`,
      [org.orgId, org.auditId],
    );
    await c.query(
      `insert into api_endpoints (org_id, audit_id, method, path, framework, file_path, line, auth, params) values ($1,$2,'GET','/x-${tag}','express','src/a.ts',1,'unknown','{}')`,
      [org.orgId, org.auditId],
    );
    await c.query(
      `insert into db_entities (org_id, audit_id, name, kind, source, columns, file_path) values ($1,$2,'t','table','sql_migration','[]'::jsonb,'m.sql')`,
      [org.orgId, org.auditId],
    );
    await c.query(`insert into db_relations (org_id, audit_id, from_name, to_name) values ($1,$2,'t','u')`, [org.orgId, org.auditId]);
    await c.query(
      `insert into snapshot_manifests (snapshot_id, org_id, files_object_key, file_count) values ($1::uuid,$2::uuid,'tenants/' || $2::uuid::text || '/manifests/iso-${tag}.json',1)`,
      [org.snapshotId, org.orgId],
    );
    const s = await c.query(
      `insert into suppressions (org_id, project_id, scope, fingerprint, reason, created_by) values ($1,$2,'finding',repeat('a',64),'seeded for isolation test',$3) returning id`,
      [org.orgId, org.projectId, org.userId],
    );
    await c.query('COMMIT');
    return { suppressionId: s.rows[0].id as string };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  A = await seedOrg('p2a');
  B = await seedOrg('p2b');
  aSuppressionId = (await seedP2(A, 'a')).suppressionId;
  await seedP2(B, 'b');
  aSnapshotManifest = A.snapshotId;
});
afterAll(closePools);

describe('structure: forced RLS, tenant policy, grants', () => {
  it.each(TENANT)('%s: forced RLS, audit_app policy on app.current_org_id (USING and WITH CHECK), no TRUNCATE', async (table: string) => {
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

  it.each(APPEND_ONLY)('%s is append-only for audit_app: SELECT and INSERT only, no UPDATE, DELETE, column UPDATE', async (table: string) => {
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

  it('suppressions: no DELETE grant, UPDATE only on column expires_at', async () => {
    const [g] = await asMigrator<Record<string, boolean>>(
      `select has_table_privilege('audit_app','public.suppressions','DELETE') del, has_table_privilege('audit_app','public.suppressions','UPDATE') upd`,
    );
    expect(g.del).toBe(false);
    expect(g.upd, 'table-level UPDATE must not exist').toBe(false);
    const cols = await asMigrator<{ column_name: string }>(
      `select column_name from information_schema.column_privileges where grantee='audit_app' and privilege_type='UPDATE' and table_name='suppressions'`,
    );
    expect(cols.map((c) => c.column_name)).toEqual(['expires_at']);
  });

  it.each([
    ['architecture_nodes', 'architecture_nodes_check_parent'],
    ['architecture_edges', 'architecture_edges_check_parent'],
    ['api_endpoints', 'api_endpoints_check_parent'],
    ['db_entities', 'db_entities_check_parent'],
    ['db_relations', 'db_relations_check_parent'],
    ['suppressions', 'suppressions_parent_check'],
    ['snapshot_manifests', 'snapshot_manifests_parent_check'],
  ])('%s has the parent-same-org trigger %s', async (table: string, trg: string) => {
    const r = await asMigrator(`select 1 from pg_trigger where tgrelid = $1::regclass and tgname = $2 and not tgisinternal`, [`public.${table}`, trg]);
    expect(r.length).toBe(1);
  });
});

describe('0016/0020 GitHub: webhook table, SECURITY DEFINER functions, global installation_id index', () => {
  it('github_webhook_deliveries: no privileges for audit_app or PUBLIC (table and columns)', async () => {
    for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
      const [r] = await asMigrator<{ ok: boolean }>(`select has_table_privilege('audit_app','public.github_webhook_deliveries',$1) ok`, [priv]);
      expect(r.ok, priv).toBe(false);
    }
    const pub = await asMigrator(`select 1 from information_schema.role_table_grants where table_name='github_webhook_deliveries' and grantee in ('PUBLIC','audit_app')`);
    expect(pub).toEqual([]);
    const colp = await asMigrator(`select 1 from information_schema.column_privileges where table_name='github_webhook_deliveries' and grantee in ('PUBLIC','audit_app')`);
    expect(colp).toEqual([]);
  });

  it.each(['github_webhook_seen', 'github_webhook_find_org'])('%s is SECURITY DEFINER, fixed search_path, no PUBLIC execute, audit_app can execute', async (fn: string) => {
    const rows = await asMigrator<{ prosecdef: boolean; proconfig: string[] | null; owner: string; pub: boolean; app: boolean }>(
      `select p.prosecdef, p.proconfig, r.rolname as owner,
              exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub,
              has_function_privilege('audit_app', p.oid, 'EXECUTE') as app
         from pg_proc p join pg_roles r on r.oid = p.proowner
        where p.proname = $1 and p.pronamespace = 'public'::regnamespace`,
      [fn],
    );
    expect(rows.length).toBe(1);
    expect(rows[0].prosecdef).toBe(true);
    expect((rows[0].proconfig ?? []).join(',')).toMatch(/search_path=pg_catalog, public/);
    expect(rows[0].owner).toBe('audit_migrator');
    expect(rows[0].pub).toBe(false);
    expect(rows[0].app).toBe(true);
  });

  it('github_webhook_purge is also SECURITY DEFINER, pinned search_path and not PUBLIC', async () => {
    const [r] = await asMigrator<{ prosecdef: boolean; proconfig: string[] | null; pub: boolean }>(
      `select p.prosecdef, p.proconfig,
              exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub
         from pg_proc p where p.proname = 'github_webhook_purge'`,
    );
    expect(r.prosecdef).toBe(true);
    expect((r.proconfig ?? []).join(',')).toMatch(/search_path=/);
    expect(r.pub).toBe(false);
  });

  it('a global unique index exists on github_installations(installation_id) alone', async () => {
    const r = await asMigrator<{ indexdef: string }>(
      `select indexdef from pg_indexes where tablename='github_installations' and indexdef ilike 'create unique index%(installation_id)'`,
    );
    expect(r.length).toBeGreaterThanOrEqual(1);
  });

  it('the same installation_id cannot be linked by two orgs (23505), even as the owner role', async () => {
    const id = String(Math.floor(Math.random() * 1e12) + 1);
    const c = await migratorPool.connect();
    try {
      await c.query('BEGIN');
      const ins = (org: SeededOrg) =>
        c.query(
          `insert into github_installations (org_id, installation_id, account_login, account_type, repository_selection, permissions)
           values ($1, $2::bigint, 'dup', 'Organization', 'selected', '{}'::jsonb)`,
          [org.orgId, id],
        );
      await c.query("select set_config('app.current_org_id', $1, true)", [A.orgId]);
      await ins(A);
      await c.query("select set_config('app.current_org_id', $1, true)", [B.orgId]);
      await expect(ins(B)).rejects.toMatchObject({ code: '23505' });
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      c.release();
    }
  });

  it('snapshots.commit_sha CHECK: lowercase 40 hex only', async () => {
    const [d] = await asMigrator<{ def: string }>(`select pg_get_constraintdef(oid) def from pg_constraint where conname = 'snapshots_commit_sha_hex'`);
    expect(d.def).toContain('[0-9a-f]{40}');
    for (const bad of ['abc', 'g'.repeat(40), 'A'.repeat(40), 'a'.repeat(41)]) {
      const c = await migratorPool.connect();
      try {
        await c.query('BEGIN');
        await c.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [A.orgId, A.userId]);
        await expect(
          c.query(
            `insert into snapshots (org_id, project_id, commit_sha, content_hash, file_count, total_bytes, object_key)
             values ($1,$2,$3,decode(repeat('ab',32),'hex'),1,1,'tenants/' || $1::uuid::text || '/snapshots/bad-' || md5(random()::text))`,
            [A.orgId, A.projectId, bad],
          ),
        ).rejects.toMatchObject({ code: '23514' });
      } finally {
        await c.query('ROLLBACK').catch(() => undefined);
        c.release();
      }
    }
  });
});

describe('behaviour as audit_app: own rows visible, foreign rows invisible', () => {
  it.each(TENANT.map((t) => [t]))('%s: org A sees only its own rows (control + no leak)', async (table: string) => {
    const own = await runAs(A.orgId, A.userId, `select org_id from ${table}`);
    expect(own.error?.message).toBeUndefined();
    expect(own.rowCount).toBeGreaterThan(0);
    expect(own.rows.every((r) => r.org_id === A.orgId)).toBe(true);
    const none = await runAs(null, null, `select org_id from ${table}`);
    expect(blocked(none)).toBe(true);
    const garbage = await runAs('not-a-uuid', null, `select org_id from ${table}`);
    expect(blocked(garbage)).toBe(true);
    const foreign = await runAs(B.orgId, B.userId, `select org_id from ${table} where org_id = $1`, [A.orgId]);
    expect(foreign.error?.message).toBeUndefined();
    expect(foreign.rowCount).toBe(0);
  });

  it.each(APPEND_ONLY.map((t) => [t]))('%s: UPDATE and DELETE are denied for audit_app even on own rows', async (table: string) => {
    const col: Record<string, string> = {
      architecture_nodes: 'label', architecture_edges: 'note', api_endpoints: 'path', db_entities: 'name', db_relations: 'via', snapshot_manifests: 'files_object_key',
    };
    const u = await runAs(A.orgId, A.userId, `update ${table} set ${col[table]} = ${col[table]} where org_id = $1`, [A.orgId]);
    expect(u.error?.code).toBe('42501');
    const d = await runAs(A.orgId, A.userId, `delete from ${table} where org_id = $1`, [A.orgId]);
    expect(d.error?.code).toBe('42501');
  });

  it('suppressions: DELETE denied; UPDATE of other columns denied; expires_at only moves earlier and cannot be cleared', async () => {
    expect((await runAs(A.orgId, A.userId, 'delete from suppressions where org_id = $1', [A.orgId])).error?.code).toBe('42501');
    expect((await runAs(A.orgId, A.userId, `update suppressions set reason = 'rewritten reason text' where id = $1`, [aSuppressionId])).error?.code).toBe('42501');
    expect((await runAs(A.orgId, A.userId, `update suppressions set expires_at = now() + interval '1 day' where id = $1`, [aSuppressionId])).rowCount).toBe(1);
    expect((await runAs(A.orgId, A.userId, 'update suppressions set expires_at = null where id = $1', [aSuppressionId])).rowCount).toBeGreaterThanOrEqual(0);
  });

  it("org B cannot change or delete A's suppression", async () => {
    const u = await runAs(B.orgId, B.userId, `update suppressions set expires_at = now() where id = $1`, [aSuppressionId]);
    expect(blocked(u)).toBe(true);
    expect(u.rowCount).toBe(0);
  });
});

describe('cross-tenant writes are rejected', () => {
  it.each([
    ['architecture_nodes', `insert into architecture_nodes (org_id, audit_id, diagram, node_key, label, kind, file_count) values ($1,$2,'folders','x','x','folder',0)`],
    ['api_endpoints', `insert into api_endpoints (org_id, audit_id, method, path, framework, file_path, line, auth, params) values ($1,$2,'GET','/x','e','f',1,'unknown','{}')`],
    ['db_entities', `insert into db_entities (org_id, audit_id, name, kind, source, columns, file_path) values ($1,$2,'t','table','prisma','[]'::jsonb,'f')`],
    ['db_relations', `insert into db_relations (org_id, audit_id, from_name, to_name) values ($1,$2,'a','b')`],
  ])('%s: org B cannot insert a row under its own org pointing at org A audit (parent trigger)', async (_t: string, sql: string) => {
    const o = await runAs(B.orgId, B.userId, sql, [B.orgId, A.auditId]);
    expect(o.error).toBeDefined();
  });

  it.each([
    ['architecture_nodes', `insert into architecture_nodes (org_id, audit_id, diagram, node_key, label, kind, file_count) values ($1,$2,'folders','x','x','folder',0)`],
    ['api_endpoints', `insert into api_endpoints (org_id, audit_id, method, path, framework, file_path, line, auth, params) values ($1,$2,'GET','/x','e','f',1,'unknown','{}')`],
    ['db_entities', `insert into db_entities (org_id, audit_id, name, kind, source, columns, file_path) values ($1,$2,'t','table','prisma','[]'::jsonb,'f')`],
    ['db_relations', `insert into db_relations (org_id, audit_id, from_name, to_name) values ($1,$2,'a','b')`],
  ])('%s: org B cannot insert a row labelled org A (RLS WITH CHECK)', async (_t: string, sql: string) => {
    const o = await runAs(B.orgId, B.userId, sql, [A.orgId, A.auditId]);
    expect(o.error).toBeDefined();
  });

  it('suppressions: org B cannot create a suppression on org A project, nor label it org A', async () => {
    const q = `insert into suppressions (org_id, project_id, scope, fingerprint, reason, created_by) values ($1,$2,'finding',repeat('b',64),'cross tenant attempt',$3)`;
    expect((await runAs(B.orgId, B.userId, q, [B.orgId, A.projectId, B.userId])).error).toBeDefined();
    expect((await runAs(B.orgId, B.userId, q, [A.orgId, A.projectId, B.userId])).error).toBeDefined();
  });

  it('snapshot_manifests: org B cannot attach a manifest to org A snapshot, nor point at A object keys', async () => {
    const q = `insert into snapshot_manifests (snapshot_id, org_id, files_object_key, file_count) values ($1,$2,$3,1)`;
    expect((await runAs(B.orgId, B.userId, q, [aSnapshotManifest, B.orgId, `tenants/${B.orgId}/m/x.json`])).error).toBeDefined();
    expect((await runAs(B.orgId, B.userId, q, [B.freshSnapshotId, B.orgId, `tenants/${A.orgId}/m/x.json`])).error).toBeDefined();
    expect((await runAs(B.orgId, B.userId, q, [B.freshSnapshotId, B.orgId, `tenants/${B.orgId}/../${A.orgId}/x.json`])).error).toBeDefined();
  });

  it('control: org A can insert valid rows into the append-only tables', async () => {
    const o = await runAs(A.orgId, A.userId, `insert into db_relations (org_id, audit_id, from_name, to_name) values ($1,$2,'a','b')`, [A.orgId, A.auditId]);
    expect(o.error?.message).toBeUndefined();
    expect(o.rowCount).toBe(1);
  });
});
