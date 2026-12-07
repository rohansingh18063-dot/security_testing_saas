import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePools, migratorPool, runAs, seedOrg, type SeededOrg } from './setup/db';

/**
 * audit_find_stale_modules / audit_find_overdue_audits are SECURITY DEFINER and see
 * every org, so they must return ids only. Rows here are COMMITTED (the functions run
 * in their own statement); every org and audit is uniquely created by this run, and
 * results are filtered to those ids so other data in the throwaway DB cannot interfere.
 */

let A: SeededOrg;
let B: SeededOrg;
/** audit id per org that holds the module fixtures. */
let auditA: string;
let auditB: string;
/** overdue-audit fixtures */
let overdueA: string;
let futureA: string;
let terminalOverdueA: string;
let overdueB: string;

async function insertCommitted(org: SeededOrg, fn: (q: (sql: string, p?: unknown[]) => Promise<{ rows: any[] }>) => Promise<void>): Promise<void> {
  const c = await migratorPool.connect();
  try {
    await c.query('BEGIN');
    await c.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [org.orgId, org.userId]);
    await fn((sql, p) => c.query(sql, p));
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

async function seedModules(org: SeededOrg): Promise<string> {
  let auditId = '';
  await insertCommitted(org, async (q) => {
    auditId = (
      await q(
        `insert into audits (org_id, project_id, snapshot_id, created_by, profile, status, plan)
         values ($1, $2, $3, $4, 'quick', 'running', '{}'::jsonb) returning id`,
        [org.orgId, org.projectId, org.snapshotId, org.userId],
      )
    ).rows[0].id;
    // module_id: status / heartbeat_at / started_at
    const rows: [string, string, string | null, string | null][] = [
      ['01', 'running', "now() - interval '10 minutes'", "now() - interval '20 minutes'"], // STALE
      ['02', 'running', 'now()', "now() - interval '20 minutes'"], // fresh heartbeat
      ['03', 'pending', "now() - interval '10 minutes'", null], // old heartbeat, but not running
      ['04', 'completed', "now() - interval '10 minutes'", "now() - interval '20 minutes'"], // terminal
      ['05', 'running', null, "now() - interval '10 minutes'"], // never beat, started long ago: STALE
      ['06', 'running', null, 'now()'], // never beat, just started
      ['07', 'error', "now() - interval '10 minutes'", "now() - interval '20 minutes'"], // terminal
    ];
    for (const [moduleId, status, hb, started] of rows) {
      await q(
        `insert into audit_modules (org_id, audit_id, module_id, status, heartbeat_at, started_at, reason, result_summary)
         values ($1, $2, $3, $4, ${hb ?? 'null'}, ${started ?? 'null'}, 'secret-reason-payload', '{"leak":"secret-summary"}'::jsonb)`,
        [org.orgId, auditId, moduleId, status],
      );
    }
  });
  return auditId;
}

async function seedAudit(org: SeededOrg, status: string, deadline: string): Promise<string> {
  let id = '';
  await insertCommitted(org, async (q) => {
    id = (
      await q(
        `insert into audits (org_id, project_id, snapshot_id, created_by, profile, status, plan, deadline_at)
         values ($1, $2, $3, $4, 'quick', $5, '{}'::jsonb, ${deadline}) returning id`,
        [org.orgId, org.projectId, org.snapshotId, org.userId, status],
      )
    ).rows[0].id;
  });
  return id;
}

beforeAll(async () => {
  A = await seedOrg('mt-a');
  B = await seedOrg('mt-b');
  auditA = await seedModules(A);
  auditB = await seedModules(B);
  overdueA = await seedAudit(A, 'running', "now() - interval '1 hour'");
  futureA = await seedAudit(A, 'running', "now() + interval '1 hour'");
  terminalOverdueA = await seedAudit(A, 'completed', "now() - interval '1 hour'");
  overdueB = await seedAudit(B, 'queued', "now() - interval '1 hour'");
});
afterAll(closePools);

describe('audit_find_stale_modules', () => {
  it('returns only running modules whose heartbeat (or start, if none) is older than the timeout', async () => {
    // Called with org A's context: the result must still span both orgs.
    const out = await runAs(A.orgId, A.userId, 'select org_id, audit_id, module_id from audit_find_stale_modules($1)', [60]);
    expect(out.error, out.error?.message).toBeUndefined();
    const mine = out.rows.filter((r) => r.audit_id === auditA || r.audit_id === auditB);
    const key = (r: Record<string, unknown>) => `${r.org_id}/${r.audit_id}/${r.module_id}`;
    expect(mine.map(key).sort()).toEqual(
      [
        `${A.orgId}/${auditA}/01`,
        `${A.orgId}/${auditA}/05`,
        `${B.orgId}/${auditB}/01`,
        `${B.orgId}/${auditB}/05`,
      ].sort(),
    );
  });

  it('works with no tenant context at all (the sweeper has none)', async () => {
    const out = await runAs(null, null, 'select audit_id, module_id from audit_find_stale_modules($1)', [60]);
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rows.filter((r) => r.audit_id === auditA).map((r) => r.module_id).sort()).toEqual(['01', '05']);
  });

  it('a long timeout excludes everything seeded here', async () => {
    const out = await runAs(null, null, 'select audit_id from audit_find_stale_modules($1)', [86400]);
    expect(out.rows.filter((r) => r.audit_id === auditA || r.audit_id === auditB)).toEqual([]);
  });

  it('returns ids only: exactly org_id, audit_id, module_id, and no payload text', async () => {
    const out = await runAs(A.orgId, A.userId, 'select * from audit_find_stale_modules($1)', [60]);
    expect(out.rowCount).toBeGreaterThan(0);
    for (const row of out.rows) {
      expect(Object.keys(row).sort()).toEqual(['audit_id', 'module_id', 'org_id']);
    }
    expect(JSON.stringify(out.rows)).not.toContain('secret-');
  });

  it.each([0, -5])('rejects a non-positive timeout (%s)', async (t: number) => {
    const out = await runAs(null, null, 'select * from audit_find_stale_modules($1)', [t]);
    expect(out.error).toBeDefined();
  });

  it('is read-only: it did not change any module', async () => {
    const [{ n }] = (await migratorPool.query("select count(*)::int as n from audit_modules where audit_id = $1 and status = 'running'", [auditA])).rows;
    expect(n).toBe(4); // 01, 02, 05, 06 are still 'running'
  });
});

describe('audit_find_overdue_audits', () => {
  it('returns non-terminal audits past their deadline, across orgs, as (org_id, audit_id) only', async () => {
    const out = await runAs(null, null, 'select * from audit_find_overdue_audits()');
    expect(out.error, out.error?.message).toBeUndefined();
    for (const row of out.rows) expect(Object.keys(row).sort()).toEqual(['audit_id', 'org_id']);
    const ids = out.rows.map((r) => r.audit_id);
    expect(ids).toContain(overdueA);
    expect(ids).toContain(overdueB);
    expect(out.rows.find((r) => r.audit_id === overdueB)?.org_id).toBe(B.orgId);
  });

  it('skips audits whose deadline is in the future and terminal audits', async () => {
    const out = await runAs(null, null, 'select audit_id from audit_find_overdue_audits()');
    const ids = out.rows.map((r) => r.audit_id);
    expect(ids).not.toContain(futureA);
    expect(ids).not.toContain(terminalOverdueA);
  });
});
