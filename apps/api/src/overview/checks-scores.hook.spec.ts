import { ChecksScoresHook } from './checks-scores.hook';
import { CheckResultsService, deriveModuleChecks } from './check-results.service';
import { ScoresService } from './scores.service';
import type { AuditFinishContext } from '../audits/finish-hooks/audit-finish-hook';

const ORG = '11111111-1111-4111-8111-111111111111';
const AID = '55555555-5555-4555-8555-555555555555';
const PID = '33333333-3333-4333-8333-333333333333';

const mod = (module_id: string, status: string, reason_code: string | null = null, reason: string | null = null) => ({
  module_id,
  status,
  reason_code,
  reason,
});

describe('deriveModuleChecks', () => {
  it('module that did not run: every planned check is not_assessed with the module reason', () => {
    const checks = deriveModuleChecks(
      mod('05', 'not_assessed', 'module_not_implemented', 'Not built yet'),
      { findingCount: 0 },
    );
    expect(checks.length).toBeGreaterThan(0);
    for (const c of checks) {
      expect(c.outcome).toBe('not_assessed');
      expect(c.reasonCode).toBe('module_not_implemented');
      expect(c.reason).toBe('Not built yet');
    }
  });

  it('error and not_applicable modules map to their own outcomes, never passed', () => {
    expect(deriveModuleChecks(mod('01', 'error', 'scanner_error', 'boom'), { findingCount: 0 }).every((c) => c.outcome === 'error')).toBe(true);
    expect(deriveModuleChecks(mod('13', 'not_applicable', 'stack_not_applicable', 'x'), { findingCount: 0 }).every((c) => c.outcome === 'not_applicable')).toBe(true);
  });

  it('pending or running at finish is not_assessed', () => {
    const c = deriveModuleChecks(mod('01', 'running'), { findingCount: 0 });
    expect(c.every((x) => x.outcome === 'not_assessed')).toBe(true);
    expect(c[0]!.reasonCode).toBe('module_not_completed');
  });

  it('secrets: files passed/failed from findings, git history always not_assessed', () => {
    const clean = deriveModuleChecks(mod('06', 'completed'), { findingCount: 0 });
    expect(clean.find((c) => c.checkId === 'secrets_in_files')!.outcome).toBe('passed');
    const git = clean.find((c) => c.checkId === 'secrets_in_git_history')!;
    expect(git.outcome).toBe('not_assessed');
    expect(git.reasonCode).toBe('no_git_history_in_upload');
    expect(git.mandatory).toBe(false);
    const dirty = deriveModuleChecks(mod('06', 'completed'), { findingCount: 2 });
    expect(dirty.find((c) => c.checkId === 'secrets_in_files')!.outcome).toBe('failed');
  });

  describe('secrets_in_git_history with a stored history bundle (Phase 2)', () => {
    const assessed = { gitHistoryAssessed: true, gitHistoryStatus: 'assessed' };
    const m06 = (summary: unknown) => ({ ...mod('06', 'completed'), result_summary: summary });
    const hist = (n: number, bundle = true) => ({ historyFindingCount: n, sourceType: 'github', hasHistoryBundle: bundle });
    const pick = (cs: ReturnType<typeof deriveModuleChecks>, id: string) => cs.find((c) => c.checkId === id)!;

    it('passed ONLY with a bundle and a finished scan; failed when history findings exist', () => {
      const clean = deriveModuleChecks(m06(assessed), { findingCount: 0, history: hist(0) });
      expect(pick(clean, 'secrets_in_git_history').outcome).toBe('passed');
      const dirty = deriveModuleChecks(m06(assessed), { findingCount: 2, history: hist(2) });
      expect(pick(dirty, 'secrets_in_git_history').outcome).toBe('failed');
    });

    it('history findings do not fail the files check (file findings are counted without them)', () => {
      const onlyHistory = deriveModuleChecks(m06(assessed), { findingCount: 2, history: hist(2) });
      expect(pick(onlyHistory, 'secrets_in_files').outcome).toBe('passed');
      const both = deriveModuleChecks(m06(assessed), { findingCount: 3, history: hist(2) });
      expect(pick(both, 'secrets_in_files').outcome).toBe('failed');
    });

    it('no bundle: not_assessed no_git_history_in_upload even if the summary says assessed; never passed', () => {
      const g = pick(deriveModuleChecks(m06(assessed), { findingCount: 0, history: hist(0, false) }), 'secrets_in_git_history');
      expect(g.outcome).toBe('not_assessed');
      expect(g.reasonCode).toBe('no_git_history_in_upload');
    });

    it('unknown facts or an old run without a summary stay not_assessed', () => {
      expect(pick(deriveModuleChecks(m06(assessed), { findingCount: 0 }), 'secrets_in_git_history').outcome).toBe('not_assessed');
      expect(pick(deriveModuleChecks(m06(null), { findingCount: 0, history: hist(0) }), 'secrets_in_git_history').outcome).toBe('not_assessed');
    });

    it('a broken history scan is error and leaves the files check alone', () => {
      const cs = deriveModuleChecks(m06({ gitHistoryAssessed: false, gitHistoryStatus: 'failed' }), { findingCount: 0, history: hist(0) });
      expect(pick(cs, 'secrets_in_git_history').outcome).toBe('error');
      expect(pick(cs, 'secrets_in_files').outcome).toBe('passed');
    });

    it('a module that did not complete never yields a history verdict of passed', () => {
      const cs = deriveModuleChecks({ ...mod('06', 'cancelled'), result_summary: assessed }, { findingCount: 0, history: hist(0) });
      expect(pick(cs, 'secrets_in_git_history').outcome).toBe('not_assessed');
    });
  });

  it('module without an entry in MODULE_CHECKS gets one generic check', () => {
    const c = deriveModuleChecks(mod('99', 'completed'), { findingCount: 0 });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ checkId: '99_module', outcome: 'passed' });
  });
});

function makeClient(modules: ReturnType<typeof mod>[]) {
  const inserted: unknown[][] = [];
  const query = jest.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes('FROM audit_modules')) return { rows: modules };
    if (sql.includes('GROUP BY module_id')) return { rows: [] };
    if (sql.includes('INSERT INTO check_results')) {
      inserted.push(params ?? []);
      return { rows: [] };
    }
    return { rows: [] };
  });
  return { client: { query }, query, inserted };
}

describe('ChecksScoresHook', () => {
  it('registers itself with order 20', () => {
    const registry = { register: jest.fn() };
    const hook = new ChecksScoresHook(registry as never, new CheckResultsService(), new ScoresService());
    hook.onModuleInit();
    expect(registry.register).toHaveBeenCalledWith(hook);
    expect(hook.order).toBe(20);
  });

  it('stores not_assessed checks for a module that did not run, and no score from nothing', async () => {
    const m = makeClient([mod('01', 'not_assessed', 'module_not_implemented', 'Not built yet')]);
    const scoreInserts: unknown[][] = [];
    // check_results read-back returns nothing in this fake, so the score step must skip.
    const hook = new ChecksScoresHook({ register: jest.fn() } as never, new CheckResultsService(), new ScoresService());
    const ctx = { client: m.client, orgId: ORG, auditId: AID, projectId: PID, snapshotId: AID, finalStatus: 'completed_partial' } as unknown as AuditFinishContext;
    await hook.run(ctx);
    expect(m.inserted).toHaveLength(1);
    const [org, audit, modules, checkIds, outcomes, codes] = m.inserted[0] as [string, string, string[], string[], string[], string[]];
    expect(org).toBe(ORG);
    expect(audit).toBe(AID);
    expect(modules.every((x) => x === '01')).toBe(true);
    expect(checkIds).toContain('appsec_static_rules');
    expect(outcomes.every((o) => o === 'not_assessed')).toBe(true);
    expect(codes.every((c) => c === 'module_not_implemented')).toBe(true);
    expect(m.query.mock.calls.some((c) => String(c[0]).includes('INSERT INTO score_summaries'))).toBe(false);
    expect(scoreInserts).toHaveLength(0);
  });

  it('is idempotent: inserts use ON CONFLICT DO NOTHING on the natural keys', async () => {
    const m = makeClient([mod('06', 'completed')]);
    const svc = new CheckResultsService();
    const ctx = { client: m.client, orgId: ORG, auditId: AID, projectId: PID, snapshotId: AID, finalStatus: 'completed' } as unknown as AuditFinishContext;
    await svc.deriveAndStore(ctx);
    await svc.deriveAndStore(ctx);
    const sql = m.query.mock.calls.map((c) => String(c[0])).filter((s) => s.includes('INSERT INTO check_results'));
    expect(sql).toHaveLength(2);
    for (const s of sql) expect(s).toContain('ON CONFLICT (audit_id, module_id, check_id) DO NOTHING');
    // Same derived payload both times.
    expect(m.inserted[0]).toEqual(m.inserted[1]);
  });

  it('score summary insert is DO NOTHING and stores the computed readiness', async () => {
    const calls: { sql: string; params?: unknown[] }[] = [];
    const client = {
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        if (sql.includes('FROM check_results')) {
          return {
            rows: [
              { module_id: '06', check_id: 'secrets_in_files', outcome: 'passed', mandatory: true },
              { module_id: '06', check_id: 'secrets_in_git_history', outcome: 'not_assessed', mandatory: false },
            ],
          };
        }
        return { rows: [] };
      }),
    };
    const ctx = { client, orgId: ORG, auditId: AID, projectId: PID, snapshotId: AID, finalStatus: 'completed' } as unknown as AuditFinishContext;
    const summary = await new ScoresService().computeAndStore(ctx);
    expect(summary).not.toBeNull();
    const ins = calls.find((c) => c.sql.includes('INSERT INTO score_summaries'))!;
    expect(ins.sql).toContain('ON CONFLICT (audit_id) DO NOTHING');
    expect(ins.params![0]).toBe(AID);
    expect(ins.params![1]).toBe(ORG);
    expect(ins.params![5]).toBe(summary!.readiness);
    // Only one planned module ran: overall coverage is below 100%, so the score cannot be a clean 100.
    expect(summary!.overall.coverage).toBeLessThan(1);
  });
});
