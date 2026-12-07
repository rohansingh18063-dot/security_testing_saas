import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asMigrator, closePools, migratorPool, newUuid, runAs, seedOrg, type Outcome, type SeededOrg } from './setup/db';

/**
 * Workstream B (migration 0011): check_results and score_summaries.
 *
 * Written against contract 4 without running; the migration is written in parallel. Assumed shape:
 *   check_results(id, org_id, audit_id fk, module_id, check_id, outcome check in
 *     (passed, failed, not_assessed, not_applicable, error), reason_code, reason, mandatory, created_at;
 *     unique(audit_id, module_id, check_id)); append-only (SELECT/INSERT).
 *   score_summaries(audit_id pk fk, org_id, formula_version, summary jsonb, partial bool, readiness text, created_at);
 *   append-only (SELECT/INSERT).
 * Both are expected to have a BEFORE INSERT parent-visibility trigger (same pattern as audit_findings_check_parent).
 * If a column name differs in the migration, fix the SQL below; do not loosen the assertions.
 *
 * The generic RLS loop in catalog.test.ts also picks both tables up automatically (they have org_id).
 */

let A: SeededOrg;
let B: SeededOrg;
/** Fresh committed audits (no check_results / score_summaries yet) so own-org inserts never hit a unique key. */
let freshA: string;
let freshA2: string;

/** Commits a queued audit for the org on its seeded snapshot (as audit_migrator with the tenant GUCs set). */
async function seedFreshAudit(org: SeededOrg): Promise<string> {
  const client = await migratorPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [org.orgId, org.userId]);
    const r = await client.query(
      `insert into audits (org_id, project_id, snapshot_id, created_by, profile, status, plan)
       values ($1, $2, $3, $4, 'quick', 'queued', '{}'::jsonb) returning id`,
      [org.orgId, org.projectId, org.snapshotId, org.userId],
    );
    await client.query('COMMIT');
    return r.rows[0].id as string;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** Commits one check_results row and one score_summaries row for org A's seeded audit (SELECT-side fixtures). */
async function seedCoverageRows(org: SeededOrg): Promise<void> {
  const client = await migratorPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [org.orgId, org.userId]);
    await client.query(
      `insert into check_results (org_id, audit_id, module_id, check_id, outcome, reason_code, reason, mandatory)
       values ($1, $2, '06', 'secrets_in_files', 'failed', null, null, true)`,
      [org.orgId, org.auditId],
    );
    await client.query(
      `insert into score_summaries (audit_id, org_id, formula_version, summary, partial, readiness)
       values ($1, $2, '1.0.0', '{"marker":"iso-score"}'::jsonb, false, 'not_ready')`,
      [org.auditId, org.orgId],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  A = await seedOrg('a');
  B = await seedOrg('b');
  await seedCoverageRows(A);
  await seedCoverageRows(B);
  freshA = await seedFreshAudit(A);
  freshA2 = await seedFreshAudit(A);
});
afterAll(closePools);

const blocked = (o: Outcome): boolean => o.error !== undefined || o.rowCount === 0;

const insertCheck = (checkId: string) =>
  `insert into check_results (org_id, audit_id, module_id, check_id, outcome, mandatory) values ($1, $2, '05', '${checkId}', 'passed', true)`;

// ------------------------------------------------------------------ matrix rows (append-only)

type Op = 'select' | 'insert' | 'update' | 'delete';
type CtxName = 'own' | 'other' | 'none' | 'garbage';

interface Row {
  table: string;
  select: string;
  /** $1 = target org id, $2 = audit id. */
  insert: () => string;
  update: string;
  delete: string;
  auditFor: (ctx: CtxName) => string;
}

const ROWS: Row[] = [
  {
    table: 'check_results',
    select: 'select org_id as k from check_results',
    insert: () => insertCheck('iso_' + newUuid().replace(/-/g, '')),
    update: "update check_results set outcome = 'passed' where org_id = $1",
    delete: 'delete from check_results where org_id = $1',
    auditFor: (ctx) => (ctx === 'other' ? B.auditId : A.auditId),
  },
  {
    table: 'score_summaries',
    select: 'select org_id as k from score_summaries',
    // PK audit_id: own-org insert targets a fresh audit that has no summary yet.
    insert: () =>
      "insert into score_summaries (audit_id, org_id, formula_version, summary, partial, readiness) values ($2, $1, '1.0.0', '{}'::jsonb, false, 'not_ready')",
    update: "update score_summaries set partial = not partial where org_id = $1",
    delete: 'delete from score_summaries where org_id = $1',
    auditFor: (ctx) => (ctx === 'other' ? B.auditId : freshA2),
  },
];

function plan(ctx: CtxName): { ctxOrg: string | null; ctxUser: string | null; target: string } {
  switch (ctx) {
    case 'own':
      return { ctxOrg: A.orgId, ctxUser: A.userId, target: A.orgId };
    case 'other': // A's context writing/reading B's rows
      return { ctxOrg: A.orgId, ctxUser: A.userId, target: B.orgId };
    case 'none':
      return { ctxOrg: null, ctxUser: null, target: A.orgId };
    case 'garbage':
      return { ctxOrg: 'not-a-uuid', ctxUser: 'not-a-uuid', target: A.orgId };
  }
}

function exec(row: Row, op: Op, ctx: CtxName): Promise<Outcome> {
  const { ctxOrg, ctxUser, target } = plan(ctx);
  if (op === 'select') return runAs(ctxOrg, ctxUser, row.select);
  const sql = op === 'insert' ? row.insert() : row[op];
  const params: unknown[] = op === 'insert' ? [target, row.auditFor(ctx)] : [target];
  return runAs(ctxOrg, ctxUser, sql, params);
}

describe.each(ROWS)('coverage tenant isolation matrix: $table', (row) => {
  it('own org: SELECT sees only own rows', async () => {
    const out = await exec(row, 'select', 'own');
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBeGreaterThan(0);
    expect(out.rows.every((r) => r.k === A.orgId)).toBe(true);
  });

  it('own org: INSERT allowed (fresh audit)', async () => {
    const out = await exec(row, 'insert', 'own');
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  it('own org: UPDATE and DELETE denied (append-only)', async () => {
    expect((await exec(row, 'update', 'own')).error, 'UPDATE must be a permission error').toBeDefined();
    expect((await exec(row, 'delete', 'own')).error, 'DELETE must be a permission error').toBeDefined();
  });

  it.each(['select', 'insert', 'update', 'delete'] as Op[])('other org: %s sees/affects nothing', async (op) => {
    const out = await exec(row, op, 'other');
    if (op === 'select') expect(out.rows.some((r) => r.k === B.orgId)).toBe(false);
    else expect(blocked(out)).toBe(true);
  });

  it.each(['none', 'garbage'] as CtxName[])('%s context: nothing visible or writable', async (ctx) => {
    const sel = await exec(row, 'select', ctx);
    expect(sel.error === undefined ? sel.rowCount : 0).toBe(0);
    for (const op of ['insert', 'update', 'delete'] as Op[]) {
      expect(blocked(await exec(row, op, ctx)), `${op} in ${ctx} context`).toBe(true);
    }
  });
});

// ------------------------------------------------------------------ catalog assertions

describe('coverage tables: catalog', () => {
  const TABLES = ['check_results', 'score_summaries'];

  it.each(TABLES)('%s has an org_id column, forced RLS and USING + WITH CHECK on app.current_org_id', async (table: string) => {
    const [t] = await asMigrator<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      'select relrowsecurity, relforcerowsecurity from pg_class where oid = $1::regclass',
      [`public.${table}`],
    );
    expect(t.relrowsecurity).toBe(true);
    expect(t.relforcerowsecurity).toBe(true);
    const pols = await asMigrator<{ using_expr: string | null; check_expr: string | null }>(
      // Only the audit_app policy is a tenant policy; migrator_all (TO audit_migrator, USING true) is the owner's maintenance policy.
      `select pg_get_expr(p.polqual, p.polrelid) as using_expr, pg_get_expr(p.polwithcheck, p.polrelid) as check_expr
         from pg_policy p where p.polrelid = $1::regclass
          and (0 = any (p.polroles) or exists (select 1 from pg_roles r where r.oid = any (p.polroles) and r.rolname = 'audit_app'))`,
      [`public.${table}`],
    );
    expect(pols.length).toBeGreaterThan(0);
    for (const p of pols) {
      expect(p.using_expr ?? '').toContain('app.current_org_id');
      expect(p.check_expr ?? '').toContain('app.current_org_id');
    }
  });

  it.each(TABLES)('%s: audit_app has SELECT and INSERT only (no UPDATE at table or column level, no DELETE, no TRUNCATE)', async (table: string) => {
    const [r] = await asMigrator<Record<string, boolean>>(
      `select has_table_privilege('audit_app', $1, 'SELECT') as sel,
              has_table_privilege('audit_app', $1, 'INSERT') as ins,
              has_table_privilege('audit_app', $1, 'UPDATE') as upd,
              has_any_column_privilege('audit_app', $1, 'UPDATE') as colupd,
              has_table_privilege('audit_app', $1, 'DELETE') as del,
              has_table_privilege('audit_app', $1, 'TRUNCATE') as trunc`,
      [`public.${table}`],
    );
    expect(r).toEqual({ sel: true, ins: true, upd: false, colupd: false, del: false, trunc: false });
  });

  it.each(TABLES)('%s has an enabled BEFORE INSERT row trigger (parent audit must be visible in the same org)', async (table: string) => {
    const t = await asMigrator<{ tgname: string; tgtype: number; tgenabled: string }>(
      `select tgname, tgtype::int as tgtype, tgenabled from pg_trigger where tgrelid = $1::regclass and not tgisinternal`,
      [`public.${table}`],
    );
    // tgtype bits: 1 = ROW, 2 = BEFORE, 4 = INSERT. The trigger name is not asserted (not verified against the migration).
    expect(t.filter((x) => (x.tgtype & 7) === 7 && x.tgenabled !== 'D').length, `${table}: no BEFORE INSERT FOR EACH ROW trigger`).toBeGreaterThan(0);
  });

  it('check_results has the outcome CHECK listing exactly the five distinct states', async () => {
    const rows = await asMigrator<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.check_results'::regclass and contype = 'c'`,
    );
    const def = rows.map((r) => r.def).find((d) => d.includes('outcome'));
    expect(def, 'outcome CHECK must exist').toBeDefined();
    for (const s of ['passed', 'failed', 'not_assessed', 'not_applicable', 'error']) expect(def).toContain(`'${s}'`);
  });

  it('check_results has a UNIQUE key on (audit_id, module_id, check_id)', async () => {
    const rows = await asMigrator<{ cols: string[] }>(
      `select array(select a.attname::text from unnest(i.indkey) with ordinality k(attnum, ord)
                     join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum order by k.ord) as cols
         from pg_index i where i.indrelid = 'public.check_results'::regclass and i.indisunique`,
    );
    const hit = rows.some((r) => r.cols.length === 3 && ['audit_id', 'module_id', 'check_id'].every((c) => r.cols.includes(c)));
    expect(hit, 'unique index on (audit_id, module_id, check_id) missing').toBe(true);
  });

  it('score_summaries is keyed by audit_id (one summary per audit)', async () => {
    const rows = await asMigrator<{ attname: string }>(
      `select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
        where i.indrelid = 'public.score_summaries'::regclass and i.indisprimary`,
    );
    expect(rows.map((r) => r.attname)).toEqual(['audit_id']);
  });
});

// ------------------------------------------------------------------ row-level behaviour

describe('check_results: constraints and cross-tenant access', () => {
  it('control: org A reads its own check result and score summary by audit id', async () => {
    const c = await runAs(A.orgId, A.userId, 'select check_id, outcome from check_results where audit_id = $1', [A.auditId]);
    expect(c.rowCount).toBeGreaterThan(0);
    const s = await runAs(A.orgId, A.userId, 'select formula_version from score_summaries where audit_id = $1', [A.auditId]);
    expect(s.rowCount).toBe(1);
  });

  it("org B cannot read org A's check results or score summary by audit id", async () => {
    expect((await runAs(B.orgId, B.userId, 'select * from check_results where audit_id = $1', [A.auditId])).rowCount).toBe(0);
    expect((await runAs(B.orgId, B.userId, 'select * from score_summaries where audit_id = $1', [A.auditId])).rowCount).toBe(0);
  });

  it("org B cannot see A's score summary JSON in any visible row", async () => {
    const all = await runAs(B.orgId, B.userId, 'select summary::text as s from score_summaries');
    // Both orgs use the same marker, so assert on row ownership instead: only B's own rows are visible.
    const owners = await runAs(B.orgId, B.userId, 'select distinct org_id as k from score_summaries');
    expect(owners.rows.every((r) => r.k === B.orgId)).toBe(true);
    expect(all.error).toBeUndefined();
  });

  it("org B cannot label a check result as org A's (WITH CHECK)", async () => {
    const out = await runAs(B.orgId, B.userId, insertCheck('iso_label_a'), [A.orgId, A.auditId]);
    expect(blocked(out)).toBe(true);
  });

  /**
   * FK checks run as the table owner and bypass RLS, so a B-labelled row could reference A's audit
   * unless the parent-visibility trigger forbids it. Same known gap as audit_findings.
   */
  it("org B cannot attach a check result to org A's audit", async () => {
    const out = await runAs(B.orgId, B.userId, insertCheck('iso_attach'), [B.orgId, A.auditId]);
    expect(blocked(out)).toBe(true);
  });

  it("org B cannot attach a score summary to org A's audit", async () => {
    const out = await runAs(
      B.orgId,
      B.userId,
      "insert into score_summaries (audit_id, org_id, formula_version, summary, partial, readiness) values ($1, $2, '1.0.0', '{}'::jsonb, false, 'not_ready')",
      [freshA, B.orgId],
    );
    expect(blocked(out)).toBe(true);
  });

  it('a check result with an unknown outcome (e.g. "secure") is rejected by the CHECK (23514)', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      "insert into check_results (org_id, audit_id, module_id, check_id, outcome, mandatory) values ($1, $2, '05', 'iso_bad_outcome', 'secure', true)",
      [A.orgId, freshA],
    );
    expect(out.error?.code).toBe('23514');
  });

  it.each(['passed', 'failed', 'not_assessed', 'not_applicable', 'error'])('outcome %s is accepted', async (outcome) => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into check_results (org_id, audit_id, module_id, check_id, outcome, reason_code, reason, mandatory)
       values ($1, $2, '05', 'iso_ok_${outcome}', $3, 'iso', 'iso reason', false)`,
      [A.orgId, freshA, outcome],
    );
    expect(out.error, out.error?.message).toBeUndefined();
  });

  it('the same (audit, module, check) twice in one transaction violates the unique key (23505)', async () => {
    // runAs runs a single statement, so use one multi-row INSERT carrying the duplicate.
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into check_results (org_id, audit_id, module_id, check_id, outcome, mandatory)
       values ($1, $2, '05', 'iso_dup', 'passed', true), ($1, $2, '05', 'iso_dup', 'failed', true)`,
      [A.orgId, freshA],
    );
    expect(out.error?.code).toBe('23505');
  });

  it('the same check id under a different module on one audit is allowed', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into check_results (org_id, audit_id, module_id, check_id, outcome, mandatory)
       values ($1, $2, '05', 'iso_same_id', 'passed', true), ($1, $2, '06', 'iso_same_id', 'passed', true)`,
      [A.orgId, freshA],
    );
    expect(out.error, out.error?.message).toBeUndefined();
  });

  it('a second score summary for the same audit is rejected (23505)', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      "insert into score_summaries (audit_id, org_id, formula_version, summary, partial, readiness) values ($1, $2, '1.0.0', '{}'::jsonb, false, 'not_ready')",
      [A.auditId, A.orgId],
    );
    expect(out.error?.code).toBe('23505');
  });

  it("org B cannot update or delete org A's check results by audit id", async () => {
    expect(blocked(await runAs(B.orgId, B.userId, "update check_results set outcome = 'passed' where audit_id = $1", [A.auditId]))).toBe(true);
    expect(blocked(await runAs(B.orgId, B.userId, 'delete from check_results where audit_id = $1', [A.auditId]))).toBe(true);
  });
});
