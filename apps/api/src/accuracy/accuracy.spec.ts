import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Reflector } from '@nestjs/core';
import { ACCURACY_LIMITATIONS, MODULE_REGISTRY, RecordAccuracyRunsRequestSchema } from '@audit/shared';
import { SessionGuard } from '../auth/session.guard';
import { PERMISSIONS_KEY } from '../auth/permission-metadata';
import { STAFF_ROLES_KEY, StaffTokenGuard } from '../compliance/staff-token.guard';
import { AccuracyController } from './accuracy.controller';
import { AccuracyStaffController } from './accuracy-staff.controller';
import { AccuracyService, buildSummary } from './accuracy.service';
import type { RunDbRow } from './accuracy.service';

const at = (s: string) => new Date(s);
const dbRow = (o: Partial<RunDbRow> = {}): RunDbRow => ({
  module_id: '01', run_at: at('2026-12-08T08:48:17.530Z'), git_sha: 'unknown', tool_versions: ['semgrep 1.95.0'], corpus_version: null,
  split: 'all', language: 'all', n_positive: 102, tp: 44, fp: 17, fn: 58,
  precision: 0.72, precision_ci_low: 0.6, precision_ci_high: 0.82, recall: 0.43, recall_ci_low: 0.34, recall_ci_high: 0.53, ...o,
});

describe('buildSummary', () => {
  it('lists every registered module; modules with no rows are not_measured with nothing filled in', () => {
    const s = buildSummary([dbRow()]);
    expect(s.modules).toHaveLength(MODULE_REGISTRY.length);
    const m13 = s.modules.find((m) => m.moduleId === '13')!;
    expect(m13).toMatchObject({ status: 'not_measured', total: null, runAt: null, toolVersions: [], splits: [] });
    expect(s.limitations).toEqual([...ACCURACY_LIMITATIONS]);
  });

  it('reports N, point values and the interval for a measured module', () => {
    const m = buildSummary([dbRow()]).modules.find((x) => x.moduleId === '01')!;
    expect(m.status).toBe('measured');
    expect(m.total).toMatchObject({ nPositive: 102, tp: 44, fp: 17, fn: 58 });
    expect(m.total?.precision).toEqual({ value: 0.72, lo: 0.6, hi: 0.82 });
    expect(m.toolVersions).toEqual(['semgrep 1.95.0']);
    expect(m.runAt).toBe('2026-12-08T08:48:17.530Z');
  });

  it('uses only the newest run of a module and never mixes older rows in', () => {
    const old = dbRow({ run_at: at('2026-11-01T00:00:00Z'), split: 'dev', precision: 0.1 });
    const s = buildSummary([old, dbRow(), dbRow({ split: 'holdout', n_positive: 26, tp: 10, fn: 16, fp: 0 })]);
    const m = s.modules.find((x) => x.moduleId === '01')!;
    expect(m.splits.map((x) => x.split)).toEqual(['holdout']);
  });

  it('keeps a metric with no interval as null and ignores unknown module ids', () => {
    const s = buildSummary([dbRow({ precision: null, precision_ci_low: null, precision_ci_high: null }), dbRow({ module_id: '98' })]);
    expect(s.modules.find((m) => m.moduleId === '01')?.total?.precision).toBeNull();
    expect(s.modules.some((m) => m.moduleId === '98')).toBe(false);
  });

  it('never contains a combined across-modules figure or the words secure, compliant or certified', () => {
    const text = JSON.stringify(buildSummary([dbRow()]));
    expect(text).not.toMatch(/\b(secure|compliant|certified)\b/i);
    expect(Object.keys(buildSummary([dbRow()]))).toEqual(['generatedAt', 'modules', 'limitations']);
  });
});

describe('AccuracyService', () => {
  it('summary reads through withoutTenant and record calls only the SECURITY DEFINER function', async () => {
    const queries: string[] = [];
    const client = { query: jest.fn(async (sql: string) => { queries.push(sql); return sql.includes('accuracy_record_run') ? { rows: [{ n: 3 }] } : { rows: [dbRow()] }; }) };
    const db = { withoutTenant: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn(client)) };
    const svc = new AccuracyService(db as never);
    expect((await svc.summary()).modules.find((m) => m.moduleId === '01')?.status).toBe('measured');
    const row = RecordAccuracyRunsRequestSchema.parse({ rows: [{
      runAt: '2026-12-08T08:48:17.530Z', gitSha: 'unknown', toolVersions: [], moduleId: '01', split: 'all', language: 'all', nPositive: 2, nNegative: null,
      tp: 1, fp: 0, fn: 1, precision: 1, precisionCiLow: 0.2, precisionCiHigh: 1, recall: 0.5, recallCiLow: 0.1, recallCiHigh: 0.9, corpusVersion: null }] }).rows;
    expect(await svc.record('alice', row)).toEqual({ inserted: 3 });
    expect(queries.filter((q) => /INSERT|UPDATE|DELETE/i.test(q.replace('accuracy_record_run', '')))).toEqual([]);
    expect(queries[queries.length - 1]).toContain('accuracy_record_run');
  });
});

describe('route protection', () => {
  const reflector = new Reflector();
  it('GET /accuracy/summary is session-guarded, open to any signed-in member (no permission), and read-only', () => {
    expect(Reflect.getMetadata('__guards__', AccuracyController)).toEqual([SessionGuard]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, AccuracyController)).toBeUndefined();
    const proto = AccuracyController.prototype as unknown as Record<string, unknown>;
    const handlers = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor');
    expect(handlers).toEqual(['summary']);
    expect(Reflect.getMetadata('method', proto.summary as object)).toBe(0); // RequestMethod.GET
  });
  it('the write route is staff-token only, with a required role', () => {
    expect(Reflect.getMetadata('__guards__', AccuracyStaffController)).toEqual([StaffTokenGuard]);
    const proto = AccuracyStaffController.prototype as unknown as Record<string, object>;
    expect(reflector.get(STAFF_ROLES_KEY, proto.record as never)).toEqual(['status']);
    expect(Reflect.getMetadata("method", proto.record!)).toBe(1); // RequestMethod.POST
  });
});

describe('scripts/load-accuracy-results.mjs (dry run)', () => {
  const script = join(__dirname, '..', '..', '..', '..', 'scripts', 'load-accuracy-results.mjs');
  const run = (doc: unknown, extra: string[] = []) => {
    const dir = mkdtempSync(join(tmpdir(), 'acc-'));
    const f = join(dir, 'a.json');
    writeFileSync(f, JSON.stringify(doc));
    return execFileSync(process.execPath, [script, '--file', f, '--dry-run', '--git-sha', 'abcdef1', ...extra], { encoding: 'utf8' });
  };
  const iv = (value: number, n: number) => ({ value, lo: value / 2, hi: Math.min(1, value + 0.1), n });
  const doc = {
    generatedAt: '2026-12-08T08:48:17.530Z',
    modules: [{ moduleId: '01', scannerVersions: ['semgrep 1.95.0'], failure: null }, { moduleId: '05', scannerVersions: ['trivy 0.58.1'], failure: 'script exited non-zero' }],
    rows: [
      { moduleId: '01', language: 'all', split: 'all', tp: 4, fp: 1, fn: 2, precision: iv(0.8, 5), recall: iv(0.667, 6) },
      { moduleId: '01', language: 'go', split: 'dev', tp: 0, fp: 0, fn: 0, precision: null, recall: null },
      { moduleId: '05', language: 'all', split: 'all', tp: 9, fp: 0, fn: 0, precision: iv(1, 9), recall: iv(1, 9) },
    ],
  };

  it('maps rows, derives N = tp + fn, keeps missing metrics as null and skips failed modules', () => {
    const { rows } = JSON.parse(run(doc, ['--corpus-version', 'c1'])) as { rows: Record<string, unknown>[] };
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ moduleId: '01', nPositive: 6, nNegative: null, gitSha: 'abcdef1', corpusVersion: 'c1', toolVersions: ['semgrep 1.95.0'], precision: 0.8 });
    expect(rows[1]).toMatchObject({ moduleId: '01', language: 'go', precision: null, recall: null, precisionCiLow: null });
    expect(() => RecordAccuracyRunsRequestSchema.parse({ rows })).not.toThrow();
  });

  it('exits non-zero on a file that is not an accuracy-all.json', () => {
    expect(() => run({ nope: true })).toThrow();
  });
});
