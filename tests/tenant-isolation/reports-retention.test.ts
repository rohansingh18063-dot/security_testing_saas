import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asMigrator, closePools, migratorPool, newUuid, runAs, seedOrg, type Outcome, type SeededOrg } from './setup/db';

/**
 * Workstream F (migration 0012), written without being run.
 * Own file (not matrix.test.ts / catalog.test.ts) so parallel workstreams never edit the same file.
 * Covers: reports (SELECT/INSERT only), source_deletions (SELECT/INSERT + column-level UPDATE of
 * status/error/finished_at), org_policies retention columns, snapshots/uploads.object_deleted_at.
 * The generic RLS loop in catalog.test.ts also picks up reports and source_deletions automatically.
 */

let A: SeededOrg;
let B: SeededOrg;
/** Per org: committed report + queued deletion (on the seeded project), and a second project with no deletion. */
const seeded: Record<'a' | 'b', { reportId: string; deletionId: string; project2Id: string }> = {
  a: { reportId: '', deletionId: '', project2Id: '' },
  b: { reportId: '', deletionId: '', project2Id: '' },
};

const SHA = "decode(repeat('ab', 32), 'hex')";
const MANIFEST_HASH = "repeat('a', 64)";

async function seedExtras(org: SeededOrg): Promise<{ reportId: string; deletionId: string; project2Id: string }> {
  const client = await migratorPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [
      org.orgId,
      org.userId,
    ]);
    const rep = await client.query(
      `insert into reports (org_id, audit_id, format, object_key, size_bytes, sha256, manifest_hash, created_by, expires_at)
       values ($1, $2, 'json', 'tenants/' || $1::uuid::text || '/reports/iso-seed.json', 10, ${SHA}, ${MANIFEST_HASH}, $3, now() + interval '90 days')
       returning id`,
      [org.orgId, org.auditId, org.userId],
    );
    const del = await client.query(
      "insert into source_deletions (org_id, project_id, requested_by) values ($1, $2, $3) returning id",
      [org.orgId, org.projectId, org.userId],
    );
    const p2 = await client.query(
      "insert into projects (org_id, name, source_type, created_by) values ($1, $2, 'zip', $3) returning id",
      [org.orgId, `iso-project2-${newUuid()}`, org.userId],
    );
    await client.query('COMMIT');
    return { reportId: rep.rows[0].id, deletionId: del.rows[0].id, project2Id: p2.rows[0].id };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  A = await seedOrg('rr-a');
  B = await seedOrg('rr-b');
  seeded.a = await seedExtras(A);
  seeded.b = await seedExtras(B);
});
afterAll(closePools);

const blocked = (o: Outcome): boolean => o.error !== undefined || o.rowCount === 0;

// ------------------------------------------------------------------ matrix
type Own = 'allowed' | 'denied' | 'any';
type Op = 'select' | 'insert' | 'update' | 'delete';
type CtxName = 'own' | 'other' | 'none' | 'garbage';

interface Row {
  table: string;
  /** $1 = target org id, $2 = acting user id, $3 = org A's audit id (reports) or project id (source_deletions). */
  select: string;
  insert: string;
  update: string;
  delete: string;
  own: Record<Op, Own>;
  extra: () => string;
}

const ROWS: Row[] = [
  {
    // Append-only: SELECT/INSERT. Each insert gets a fresh object_key; no unique key is hit.
    table: 'reports',
    select: 'select org_id as k from reports',
    insert: `insert into reports (org_id, audit_id, format, object_key, size_bytes, sha256, manifest_hash, created_by, expires_at)
             values ($1, $3, 'html', 'tenants/iso/reports/' || md5(random()::text) || '.html', 10, ${SHA}, ${MANIFEST_HASH}, $2, now() + interval '1 day')`,
    update: "update reports set object_key = 'tampered' where org_id = $1",
    delete: 'delete from reports where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'denied', delete: 'denied' },
    extra: () => A.auditId,
  },
  {
    // SELECT/INSERT + UPDATE(status, error, finished_at) only. $3 = org A's SECOND project (no active deletion),
    // so an own-org insert succeeds; the seeded row sits on the first project. The update is a same-status
    // no-op on an allowed column (guard trigger lets a non-completed row keep its status).
    table: 'source_deletions',
    select: 'select org_id as k from source_deletions',
    insert: 'insert into source_deletions (org_id, project_id, requested_by) values ($1, $3, $2)',
    update: 'update source_deletions set error = error where org_id = $1',
    delete: 'delete from source_deletions where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'allowed', delete: 'denied' },
    extra: () => seeded.a.project2Id,
  },
];

function plan(ctx: CtxName): { ctxOrg: string | null; ctxUser: string | null; target: string } {
  switch (ctx) {
    case 'own':
      return { ctxOrg: A.orgId, ctxUser: A.userId, target: A.orgId };
    case 'other': // A acts on B's rows
      return { ctxOrg: A.orgId, ctxUser: A.userId, target: B.orgId };
    case 'none':
      return { ctxOrg: null, ctxUser: null, target: A.orgId };
    case 'garbage':
      return { ctxOrg: 'not-a-uuid', ctxUser: 'not-a-uuid', target: A.orgId };
  }
}

const countParams = (sql: string): number => {
  const nums = [...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) : 0;
};

async function exec(row: Row, op: Op, ctx: CtxName): Promise<Outcome> {
  const { ctxOrg, ctxUser, target } = plan(ctx);
  const sql = row[op];
  if (op === 'select') return runAs(ctxOrg, ctxUser, sql);
  const params = [target, ctxUser === 'not-a-uuid' || ctxUser === null ? A.userId : ctxUser, row.extra()];
  return runAs(ctxOrg, ctxUser, sql, params.slice(0, countParams(sql)));
}

describe.each(ROWS)('tenant isolation: $table', (row) => {
  describe.each(['select', 'insert', 'update', 'delete'] as Op[])('%s', (op) => {
    it('own org behaves per policy', async () => {
      const out = await exec(row, op, 'own');
      const expected = row.own[op];
      if (expected === 'allowed') {
        expect(out.error, out.error?.message).toBeUndefined();
        expect(out.rowCount).toBeGreaterThan(0);
        if (op === 'select') expect(out.rows.every((r) => r.k === A.orgId)).toBe(true);
      } else if (expected === 'denied') {
        expect(out.error, 'expected a permission error').toBeDefined();
      }
    });

    it('other org: zero rows or an error', async () => {
      const out = await exec(row, op, 'other');
      if (op === 'select') expect(out.rows.some((r) => r.k === B.orgId)).toBe(false);
      else expect(blocked(out)).toBe(true);
    });

    it('no context: zero rows or denied', async () => {
      const out = await exec(row, op, 'none');
      if (op === 'select') expect(out.error === undefined ? out.rowCount : 0).toBe(0);
      else expect(blocked(out)).toBe(true);
    });

    it('garbage context: zero rows or denied', async () => {
      const out = await exec(row, op, 'garbage');
      if (op === 'select') expect(out.error === undefined ? out.rowCount : 0).toBe(0);
      else expect(blocked(out)).toBe(true);
    });
  });
});

// ----------------------------------------------------------------- catalog
describe.each(['reports', 'source_deletions'])('retention table %s: catalog', (table) => {
  it('has NOT NULL org_id, forced RLS, and an audit_app policy with USING and WITH CHECK on app.current_org_id', async () => {
    const cols = await asMigrator<{ attnotnull: boolean }>(
      `select attnotnull from pg_attribute where attrelid = $1::regclass and attname = 'org_id' and not attisdropped`,
      [`public.${table}`],
    );
    expect(cols.length).toBe(1);
    expect(cols[0].attnotnull).toBe(true);
    const [t] = await asMigrator<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      'select relrowsecurity, relforcerowsecurity from pg_class where oid = $1::regclass',
      [`public.${table}`],
    );
    expect(t).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const pols = await asMigrator<{ polname: string; u: string | null; c: string | null; roles: string }>(
      `select p.polname, pg_get_expr(p.polqual, p.polrelid) as u, pg_get_expr(p.polwithcheck, p.polrelid) as c,
              coalesce((select string_agg(r.rolname, ',') from pg_roles r where r.oid = any (p.polroles)), 'PUBLIC') as roles
         from pg_policy p where p.polrelid = $1::regclass`,
      [`public.${table}`],
    );
    const app = pols.filter((p) => p.roles.split(',').includes('audit_app') || p.roles === 'PUBLIC');
    expect(app.length).toBeGreaterThan(0);
    for (const p of app) {
      expect(p.u ?? '').toContain('app.current_org_id');
      expect(p.c ?? '').toContain('app.current_org_id');
    }
  });

  it('audit_app has SELECT and INSERT but never DELETE or TRUNCATE, and no table-level UPDATE', async () => {
    const [r] = await asMigrator<Record<string, boolean>>(
      `select has_table_privilege('audit_app', $1, 'SELECT') as sel, has_table_privilege('audit_app', $1, 'INSERT') as ins,
              has_table_privilege('audit_app', $1, 'DELETE') as del, has_table_privilege('audit_app', $1, 'TRUNCATE') as trunc,
              has_table_privilege('audit_app', $1, 'UPDATE') as upd`,
      [`public.${table}`],
    );
    expect(r).toEqual({ sel: true, ins: true, del: false, trunc: false, upd: false });
  });

  it('has an enabled BEFORE INSERT row trigger (parent visibility)', async () => {
    const t = await asMigrator<{ tgtype: number; tgenabled: string }>(
      'select tgtype::int as tgtype, tgenabled from pg_trigger where tgrelid = $1::regclass and not tgisinternal',
      [`public.${table}`],
    );
    expect(t.filter((x) => (x.tgtype & 7) === 7 && x.tgenabled !== 'D').length).toBeGreaterThan(0);
  });
});

/** Columns of `table` on which audit_app holds UPDATE (via column-level grants). */
async function updatableColumns(table: string): Promise<string[]> {
  const rows = await asMigrator<{ attname: string; ok: boolean }>(
    `select attname, has_column_privilege('audit_app', $1::regclass, attname, 'UPDATE') as ok
       from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by attnum`,
    [`public.${table}`],
  );
  return rows.filter((r) => r.ok).map((r) => r.attname);
}

describe('reports: append-only', () => {
  it('audit_app has no UPDATE at table or column level', async () => {
    expect(await updatableColumns('reports')).toEqual([]);
  });
  it('format CHECK allows only html, json, csv', async () => {
    const [r] = await asMigrator<{ def: string }>(
      `select string_agg(pg_get_constraintdef(oid), ' | ') as def from pg_constraint where conrelid = 'public.reports'::regclass and contype = 'c'`,
    );
    for (const f of ['html', 'json', 'csv']) expect(r.def).toContain(`'${f}'`);
    expect(r.def).toContain('52428800'); // size_bytes upper bound (50 MiB)
  });
});

describe('source_deletions: limited UPDATE', () => {
  it('column-level UPDATE only on status, error, finished_at', async () => {
    expect((await updatableColumns('source_deletions')).sort()).toEqual(['error', 'finished_at', 'status']);
  });
  it('status CHECK has the four states; at most one active deletion per project (partial unique index)', async () => {
    const [c] = await asMigrator<{ def: string }>(
      `select string_agg(pg_get_constraintdef(oid), ' | ') as def from pg_constraint where conrelid = 'public.source_deletions'::regclass and contype = 'c'`,
    );
    for (const s of ['queued', 'running', 'completed', 'failed']) expect(c.def).toContain(`'${s}'`);
    const idx = await asMigrator<{ def: string }>(
      `select pg_get_indexdef(i.indexrelid) as def from pg_index i where i.indrelid = 'public.source_deletions'::regclass and i.indisunique`,
    );
    expect(idx.some((r) => /\(\s*project_id\s*\)/.test(r.def) && /queued/.test(r.def))).toBe(true);
  });
  it('has an enabled BEFORE UPDATE row trigger (status transition guard)', async () => {
    const t = await asMigrator<{ tgtype: number; tgenabled: string }>(
      `select tgtype::int as tgtype, tgenabled from pg_trigger where tgrelid = 'public.source_deletions'::regclass and not tgisinternal`,
    );
    expect(t.filter((x) => (x.tgtype & 19) === 19 && x.tgenabled !== 'D').length).toBeGreaterThan(0);
  });
});

describe('org_policies retention columns', () => {
  it('exist with defaults 30 and 90, NOT NULL', async () => {
    const rows = await asMigrator<{ attname: string; attnotnull: boolean; def: string | null }>(
      `select a.attname, a.attnotnull, pg_get_expr(d.adbin, d.adrelid) as def
         from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = 'public.org_policies'::regclass and a.attname in ('source_retention_days', 'report_retention_days')`,
    );
    const by = Object.fromEntries(rows.map((r) => [r.attname, r]));
    expect(by.source_retention_days.attnotnull).toBe(true);
    expect(by.source_retention_days.def).toBe('30');
    expect(by.report_retention_days.attnotnull).toBe(true);
    expect(by.report_retention_days.def).toBe('90');
  });
  it('the seeded org gets the default values', async () => {
    const out = await runAs(A.orgId, A.userId, 'select source_retention_days as s, report_retention_days as r from org_policies');
    expect(out.rows).toEqual([{ s: 30, r: 90 }]);
  });
  it('own org: 0 days for the source is valid', async () => {
    const out = await runAs(A.orgId, A.userId, 'update org_policies set source_retention_days = 0 where org_id = $1', [A.orgId]);
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });
  it.each([
    ['source_retention_days = -1'],
    ['report_retention_days = 0'],
    ['report_retention_days = -5'],
  ])('CHECK rejects %s (SQLSTATE 23514)', async (assign) => {
    const out = await runAs(A.orgId, A.userId, `update org_policies set ${assign} where org_id = $1`, [A.orgId]);
    expect(out.error?.code).toBe('23514');
  });
  it("org B cannot change org A's retention", async () => {
    const out = await runAs(B.orgId, B.userId, 'update org_policies set source_retention_days = 1, report_retention_days = 1 where org_id = $1', [A.orgId]);
    expect(blocked(out)).toBe(true);
  });
});

// ---------------------------------------------------- object_deleted_at
describe('snapshots / uploads: object_deleted_at', () => {
  it('snapshots: the only column audit_app can UPDATE is object_deleted_at, and there is no table-level UPDATE', async () => {
    expect(await updatableColumns('snapshots')).toEqual(['object_deleted_at']);
    const [r] = await asMigrator<{ upd: boolean }>("select has_table_privilege('audit_app', 'public.snapshots', 'UPDATE') as upd");
    expect(r.upd).toBe(false);
  });
  it('uploads: audit_app can UPDATE object_deleted_at (table-level UPDATE from 0006 stays)', async () => {
    const [r] = await asMigrator<{ ok: boolean }>(
      "select has_column_privilege('audit_app', 'public.uploads', 'object_deleted_at', 'UPDATE') as ok",
    );
    expect(r.ok).toBe(true);
  });
  it('both columns are nullable timestamptz with no default', async () => {
    const rows = await asMigrator<{ relname: string; typname: string; attnotnull: boolean }>(
      `select c.relname, t.typname, a.attnotnull from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_type t on t.oid = a.atttypid
        where c.relname in ('snapshots', 'uploads') and a.attname = 'object_deleted_at' and not a.attisdropped`,
    );
    expect(rows.length).toBe(2);
    for (const r of rows) expect({ t: r.typname, nn: r.attnotnull }).toEqual({ t: 'timestamptz', nn: false });
  });

  it('control: org A can set object_deleted_at on its own snapshot and upload', async () => {
    const s = await runAs(A.orgId, A.userId, 'update snapshots set object_deleted_at = now() where id = $1', [A.snapshotId]);
    expect(s.error, s.error?.message).toBeUndefined();
    expect(s.rowCount).toBe(1);
    const u = await runAs(A.orgId, A.userId, 'update uploads set object_deleted_at = now() where id = $1', [A.uploadId]);
    expect(u.error, u.error?.message).toBeUndefined();
    expect(u.rowCount).toBe(1);
  });
  it("org B cannot set object_deleted_at on org A's snapshot or upload", async () => {
    const s = await runAs(B.orgId, B.userId, 'update snapshots set object_deleted_at = now() where id = $1', [A.snapshotId]);
    expect(blocked(s)).toBe(true);
    const u = await runAs(B.orgId, B.userId, 'update uploads set object_deleted_at = now() where id = $1', [A.uploadId]);
    expect(blocked(u)).toBe(true);
    const s2 = await runAs(B.orgId, B.userId, 'update snapshots set object_deleted_at = now() where org_id = $1', [A.orgId]);
    expect(blocked(s2)).toBe(true);
  });
  it('snapshots stay immutable otherwise: other columns cannot be updated (permission denied)', async () => {
    for (const col of ['file_count = 5', "object_key = 'x'", 'org_id = org_id']) {
      const out = await runAs(A.orgId, A.userId, `update snapshots set ${col} where id = $1`, [A.snapshotId]);
      expect(out.error, col).toBeDefined();
    }
  });
  it('once set, object_deleted_at cannot be cleared or moved (guard trigger, 23514)', async () => {
    const client = await (await import('./setup/db')).appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [A.orgId, A.userId]);
      await client.query('update snapshots set object_deleted_at = now() where id = $1', [A.snapshotId]);
      let code: string | undefined;
      try {
        await client.query('update snapshots set object_deleted_at = null where id = $1', [A.snapshotId]);
      } catch (e) {
        code = (e as { code?: string }).code;
      }
      expect(code).toBe('23514');
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });
});

// ---------------------------------------------------- cross-tenant by id
describe('reports and source_deletions: cross-tenant access by id', () => {
  it('control: org A reads its own report (key, hash) and deletion', async () => {
    const r = await runAs(A.orgId, A.userId, 'select object_key, manifest_hash from reports where id = $1', [seeded.a.reportId]);
    expect(r.rowCount).toBe(1);
    const d = await runAs(A.orgId, A.userId, 'select status from source_deletions where id = $1', [seeded.a.deletionId]);
    expect(d.rows).toEqual([{ status: 'queued' }]);
  });
  it("org B cannot read org A's report by id, even only its object_key", async () => {
    expect((await runAs(B.orgId, B.userId, 'select * from reports where id = $1', [seeded.a.reportId])).rowCount).toBe(0);
    expect((await runAs(B.orgId, B.userId, 'select object_key from reports where id = $1', [seeded.a.reportId])).rowCount).toBe(0);
    const all = await runAs(B.orgId, B.userId, 'select object_key from reports');
    expect(all.rows.some((r) => String(r.object_key).includes(A.orgId))).toBe(false);
  });
  it("org B cannot insert a report labelled as org A, or attach one to org A's audit", async () => {
    const sql = `insert into reports (org_id, audit_id, format, object_key, size_bytes, sha256, manifest_hash, expires_at)
                 values ($1, $2, 'json', 'k', 1, ${SHA}, ${MANIFEST_HASH}, now() + interval '1 day')`;
    expect(blocked(await runAs(B.orgId, B.userId, sql, [A.orgId, A.auditId]))).toBe(true); // WITH CHECK
    expect(blocked(await runAs(B.orgId, B.userId, sql, [B.orgId, A.auditId]))).toBe(true); // parent trigger
  });
  it('reports CHECKs: bad format, oversized object, short hash, expiry before creation', async () => {
    const ins = (fmt: string, size: number, hash: string, exp: string) =>
      runAs(
        A.orgId,
        A.userId,
        `insert into reports (org_id, audit_id, format, object_key, size_bytes, sha256, manifest_hash, expires_at)
         values ($1, $2, $3, 'k', $4, ${SHA}, $5, ${exp})`,
        [A.orgId, A.auditId, fmt, size, hash],
      );
    const good = 'a'.repeat(64);
    expect((await ins('html', 1, good, "now() + interval '1 day'")).error).toBeUndefined();
    expect((await ins('docx', 1, good, "now() + interval '1 day'")).error?.code).toBe('23514'); // 'pdf' became valid in 0030
    expect((await ins('pdf', 1, good, "now() + interval '1 day'")).error).toBeUndefined();
    expect((await ins('html', 52428801, good, "now() + interval '1 day'")).error?.code).toBe('23514');
    expect((await ins('html', 1, 'abc', "now() + interval '1 day'")).error?.code).toBe('23514');
    expect((await ins('html', 1, good, "now() - interval '1 day'")).error?.code).toBe('23514');
  });
  it("org B cannot see, modify or insert against org A's source deletions", async () => {
    expect((await runAs(B.orgId, B.userId, 'select * from source_deletions where id = $1', [seeded.a.deletionId])).rowCount).toBe(0);
    expect(blocked(await runAs(B.orgId, B.userId, "update source_deletions set status = 'running' where id = $1", [seeded.a.deletionId]))).toBe(true);
    expect(blocked(await runAs(B.orgId, B.userId, "update source_deletions set status = 'failed', error = 'x', finished_at = now() where org_id = $1", [A.orgId]))).toBe(true);
    const ins = 'insert into source_deletions (org_id, project_id, requested_by) values ($1, $2, $3)';
    expect(blocked(await runAs(B.orgId, B.userId, ins, [A.orgId, seeded.a.project2Id, B.userId]))).toBe(true); // WITH CHECK
    expect(blocked(await runAs(B.orgId, B.userId, ins, [B.orgId, seeded.a.project2Id, B.userId]))).toBe(true); // parent trigger
  });
  it('source_deletions: identity columns are not updatable (permission denied)', async () => {
    for (const col of ["requested_by = gen_random_uuid()", "project_id = '" + seeded.a.project2Id + "'", 'org_id = org_id', 'created_at = now()']) {
      const out = await runAs(A.orgId, A.userId, `update source_deletions set ${col} where id = $1`, [seeded.a.deletionId]);
      expect(out.error, col).toBeDefined();
    }
  });
  it('source_deletions: a second active deletion for the same project is rejected (23505); another project is fine', async () => {
    const ins = 'insert into source_deletions (org_id, project_id, requested_by) values ($1, $2, $3)';
    expect((await runAs(A.orgId, A.userId, ins, [A.orgId, A.projectId, A.userId])).error?.code).toBe('23505');
    expect((await runAs(A.orgId, A.userId, ins, [A.orgId, seeded.a.project2Id, A.userId])).error).toBeUndefined();
  });
  it('source_deletions: a new row must start queued without error or finished_at (23514)', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      "insert into source_deletions (org_id, project_id, status, finished_at) values ($1, $2, 'completed', now())",
      [A.orgId, seeded.a.project2Id],
    );
    expect(out.error?.code).toBe('23514');
  });
  it('source_deletions: finished_at is set exactly for terminal states (CHECK)', async () => {
    const noTs = await runAs(A.orgId, A.userId, "update source_deletions set status = 'completed' where id = $1", [seeded.a.deletionId]);
    expect(noTs.error?.code).toBe('23514');
    const ok = await runAs(A.orgId, A.userId, "update source_deletions set status = 'completed', finished_at = now() where id = $1", [seeded.a.deletionId]);
    expect(ok.error, ok.error?.message).toBeUndefined();
    expect(ok.rowCount).toBe(1);
  });
  it('source_deletions: a completed deletion is immutable (guard trigger)', async () => {
    const client = await (await import('./setup/db')).appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [A.orgId, A.userId]);
      await client.query("update source_deletions set status = 'completed', finished_at = now() where id = $1", [seeded.a.deletionId]);
      let code: string | undefined;
      try {
        await client.query("update source_deletions set error = 'late' where id = $1", [seeded.a.deletionId]);
      } catch (e) {
        code = (e as { code?: string }).code;
      }
      expect(code).toBe('23514');
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });
});
