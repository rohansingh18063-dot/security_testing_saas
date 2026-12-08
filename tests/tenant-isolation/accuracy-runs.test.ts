import { afterAll, describe, expect, it } from 'vitest';
import { appPool, asMigrator, closePools, migratorPool, runAs } from './setup/db';

/**
 * accuracy_runs (0038): global product-level data. audit_app can read it and can write ONLY through
 * accuracy_record_run; rows cannot be changed or removed by anyone (append-only trigger).
 * The table is append-only, so every test that inserts does it inside a transaction that is rolled back: no test row stays.
 */
afterAll(closePools);

const row = (o: Record<string, unknown> = {}) => ({
  runAt: '2000-01-01T00:00:00.000Z', gitSha: 'unknown', toolVersions: ['t 1'], moduleId: '98', split: 'all', language: 'all',
  nPositive: 4, nNegative: null, tp: 3, fp: 1, fn: 1, precision: 0.75, precisionCiLow: 0.3, precisionCiHigh: 0.95,
  recall: 0.75, recallCiLow: 0.3, recallCiHigh: 0.95, corpusVersion: null, ...o,
});

describe('accuracy_runs', () => {
  it('audit_app cannot INSERT, UPDATE or DELETE directly', async () => {
    const ins = await runAs(null, null,
      `insert into accuracy_runs (run_id, run_at, loaded_by, git_sha, tool_versions, module_id, split, language, n_positive, tp, fp, fn)
       values (gen_random_uuid(), now(), 'x', 'unknown', '[]', '97', 'all', 'all', 0, 0, 0, 0)`);
    expect(ins.error?.message ?? '').toMatch(/permission denied/i);
    const upd = await runAs(null, null, `update accuracy_runs set tp = tp`);
    expect(upd.error?.message ?? '').toMatch(/permission denied/i);
    const del = await runAs(null, null, `delete from accuracy_runs`);
    expect(del.error?.message ?? '').toMatch(/permission denied/i);
  });

  it('the SECURITY DEFINER function inserts valid rows, is idempotent, and audit_app can then read them', async () => {
    const payload = JSON.stringify([row()]);
    const c = await appPool.connect();
    try {
      await c.query('BEGIN');
      const first = await c.query(`select accuracy_record_run('tenant-isolation-test', $1::jsonb) as n`, [payload]);
      expect(first.rows[0].n).toBe(1);
      const again = await c.query(`select accuracy_record_run('tenant-isolation-test', $1::jsonb) as n`, [payload]);
      expect(again.rows[0].n).toBe(0);
      const read = await c.query(`select count(*)::int as n from accuracy_runs where module_id = '98'`);
      expect(read.rows[0].n).toBe(1);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
    const [left] = await asMigrator<{ n: number }>(`select count(*)::int as n from accuracy_runs where module_id = '98'`);
    expect(left.n).toBe(0);
  });

  it('rejects inconsistent or malformed input (counts, out-of-range values, bad ids, empty array)', async () => {
    const bad: Array<[string, unknown]> = [
      ['n_positive <> tp + fn', row({ moduleId: '96', nPositive: 9 })],
      ['precision above 1', row({ moduleId: '96', precision: 1.5 })],
      ['module id shape', row({ moduleId: 'ab' })],
      ['split value', row({ moduleId: '96', split: 'test' })],
      ['git sha shape', row({ moduleId: '96', gitSha: 'not a sha!' })],
      ['ci low above high', row({ moduleId: '96', recallCiLow: 0.9, recallCiHigh: 0.1 })],
    ];
    for (const [why, r] of bad) {
      const res = await runAs(null, null, `select accuracy_record_run('tenant-isolation-test', $1::jsonb)`, [JSON.stringify([r])]);
      expect(res.error, why).toBeDefined();
    }
    const empty = await runAs(null, null, `select accuracy_record_run('tenant-isolation-test', '[]'::jsonb)`);
    expect(empty.error).toBeDefined();
    const badWho = await runAs(null, null, `select accuracy_record_run('bad actor!', $1::jsonb)`, [JSON.stringify([row({ moduleId: '96' })])]);
    expect(badWho.error).toBeDefined();
    const [n] = await asMigrator<{ n: number }>(`select count(*)::int as n from accuracy_runs where module_id = '96'`);
    expect(n.n).toBe(0);
  });

  it('rows cannot be updated or deleted even by the owner role', async () => {
    const c = await migratorPool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`select accuracy_record_run('tenant-isolation-test', $1::jsonb)`, [JSON.stringify([row()])]);
      await c.query('SAVEPOINT a');
      await expect(c.query(`update accuracy_runs set tp = tp where module_id = '98'`)).rejects.toThrow(/append-only/);
      await c.query('ROLLBACK TO SAVEPOINT a');
      await expect(c.query(`delete from accuracy_runs where module_id = '98'`)).rejects.toThrow(/append-only/);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });
});
