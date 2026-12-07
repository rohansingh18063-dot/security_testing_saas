// WRITTEN, NOT RUN (build-only rule). Uses jest like the other apps/api specs. TODO(verify on first run).
import { deriveT2Checks, parseT2Summary, scopeSentence } from './t2-checks.mapper';
import { toProjectDto } from './t2-scope.service';
import { groupByRule } from './t2-module-specs';

const summary = (over: Record<string, unknown> = {}) => ({
  languagesAssessed: ['typescript'],
  unassessedLanguages: [],
  languageScanTruncated: false,
  scanErrorCount: 0,
  hypothesisCount: 0,
  ...over,
});
const mod = (module_id: string, over: Record<string, unknown> = {}) => ({
  module_id,
  status: 'completed',
  reason_code: null,
  reason: null,
  result_summary: summary(),
  ...over,
});
const outcomeOf = (checks: ReturnType<typeof deriveT2Checks>, id: string) => checks.find((c) => c.checkId === id)!;

describe('parseT2Summary', () => {
  it('rejects anything that is not a T2 summary', () => {
    expect(parseT2Summary(null)).toBeNull();
    expect(parseT2Summary([])).toBeNull();
    expect(parseT2Summary({ scanner: 'semgrep' })).toBeNull();
  });
  it('reads lists defensively', () => {
    expect(parseT2Summary(summary({ unassessedLanguages: ['go', 7, null] }))!.unassessedLanguages).toEqual(['go']);
  });
});

describe('deriveT2Checks, single-check modules', () => {
  it('clean in full scope: passed, worded as assessed scope only (never "secure")', () => {
    const c = outcomeOf(deriveT2Checks(mod('02') as never, {}), 'authz_static_rules');
    expect(c.outcome).toBe('passed');
    expect(c.reason).toContain('assessed scope');
    expect(c.reason!.toLowerCase()).toContain('not a statement that the code is secure');
  });
  it('findings: failed', () => {
    expect(outcomeOf(deriveT2Checks(mod('11') as never, { 't2-errors-empty-catch': 2 }), 'errors_logging_static_rules').outcome).toBe('failed');
  });
  it('clean but part of the project is in an uncovered language: not_assessed, never passed', () => {
    const c = outcomeOf(deriveT2Checks(mod('19', { result_summary: summary({ unassessedLanguages: ['go'] }) }) as never, {}), 'reliability_static_rules');
    expect(c).toMatchObject({ outcome: 'not_assessed', reasonCode: 'partial_language_coverage' });
    expect(c.reason).toContain('go');
  });
  it('findings plus uncovered language: still failed, reason names the gap', () => {
    const c = outcomeOf(deriveT2Checks(mod('20', { result_summary: summary({ unassessedLanguages: ['java'] }) }) as never, { 't2-ai-llm-output-to-sql': 1 }), 'ai_security_static_rules');
    expect(c.outcome).toBe('failed');
    expect(c.reason).toContain('java');
  });
  it('scanner errors with zero findings: not_assessed', () => {
    const c = outcomeOf(deriveT2Checks(mod('02', { result_summary: summary({ scanErrorCount: 3 }) }) as never, {}), 'authz_static_rules');
    expect(c).toMatchObject({ outcome: 'not_assessed', reasonCode: 'scan_errors' });
  });
  it('completed without a usable summary: not_assessed unless findings exist', () => {
    expect(outcomeOf(deriveT2Checks(mod('02', { result_summary: null }) as never, {}), 'authz_static_rules')).toMatchObject({ outcome: 'not_assessed', reasonCode: 'scope_unknown' });
    expect(outcomeOf(deriveT2Checks(mod('02', { result_summary: null }) as never, { 't2-auth-jwt-alg-none': 1 }), 'authz_static_rules').outcome).toBe('failed');
  });
  it('module not completed: every check carries the module state, never passed', () => {
    for (const status of ['pending', 'running', 'skipped', 'cancelled', 'not_assessed']) {
      for (const c of deriveT2Checks(mod('02', { status }) as never, {})) expect(c.outcome).toBe('not_assessed');
    }
    expect(deriveT2Checks(mod('02', { status: 'error', reason_code: 'scanner_error' }) as never, {})[0]!.outcome).toBe('error');
    expect(deriveT2Checks(mod('02', { status: 'not_applicable', reason_code: 'no_source_files' }) as never, {})[0]!.outcome).toBe('not_applicable');
  });
  it('five outcomes stay distinct and unknown module ids yield no checks', () => {
    expect(deriveT2Checks(mod('99') as never, {})).toEqual([]);
  });
});

describe('deriveT2Checks, module 12', () => {
  const inv = (over: Record<string, unknown> = {}) => ({ approximate: true, truncated: false, testFiles: 4, testCases: 12, ...over });
  it('splits inventory, quality and coverage and keeps the no-tests rule out of the quality check', () => {
    const checks = deriveT2Checks(mod('12', { result_summary: summary({ inventory: inv(), coverage: { status: 'none_found' } }) }) as never, { 't2-test-none-found': 1 });
    expect(outcomeOf(checks, 'test_inventory').outcome).toBe('failed');
    expect(outcomeOf(checks, 'test_quality_static').outcome).toBe('passed');
    expect(outcomeOf(checks, 'test_coverage_import')).toMatchObject({ outcome: 'not_assessed', reasonCode: 'no_coverage_report' });
  });
  it('skipped tests fail the quality check only', () => {
    const checks = deriveT2Checks(mod('12', { result_summary: summary({ inventory: inv(), coverage: { status: 'none_found' } }) }) as never, { 't2-test-skipped': 3 });
    expect(outcomeOf(checks, 'test_inventory').outcome).toBe('passed');
    expect(outcomeOf(checks, 'test_quality_static').outcome).toBe('failed');
  });
  it('an imported coverage figure is passed but explicitly unverified and not measured', () => {
    const checks = deriveT2Checks(mod('12', { result_summary: summary({ inventory: inv(), coverage: { status: 'imported', file: 'coverage/lcov.info', linePct: 70 } }) }) as never, {});
    const c = outcomeOf(checks, 'test_coverage_import');
    expect(c).toMatchObject({ outcome: 'passed', reasonCode: 'reported_by_repository_unverified' });
    expect(c.reason).toContain('did not run the tests');
  });
  it('an unreadable report is not_assessed', () => {
    const checks = deriveT2Checks(mod('12', { result_summary: summary({ inventory: inv(), coverage: { status: 'unparseable' } }) }) as never, {});
    expect(outcomeOf(checks, 'test_coverage_import').reasonCode).toBe('coverage_report_unreadable');
  });
  it('a truncated inventory with zero files is not_assessed, not passed', () => {
    const checks = deriveT2Checks(mod('12', { result_summary: summary({ inventory: inv({ truncated: true, testFiles: 0 }), coverage: { status: 'none_found' } }) }) as never, {});
    expect(outcomeOf(checks, 'test_inventory')).toMatchObject({ outcome: 'not_assessed', reasonCode: 'inventory_truncated' });
  });
  it('mandatory flags follow checks-3d: coverage import is optional', () => {
    const checks = deriveT2Checks(mod('12', { result_summary: summary({ inventory: inv(), coverage: { status: 'none_found' } }) }) as never, {});
    expect(outcomeOf(checks, 'test_coverage_import').mandatory).toBe(false);
    expect(outcomeOf(checks, 'test_inventory').mandatory).toBe(true);
  });
});

describe('scopeSentence', () => {
  it('names assessed and unassessed languages', () => {
    expect(scopeSentence(parseT2Summary(summary({ unassessedLanguages: ['go'] }))!)).toBe('Looked at typescript code only. Not assessed: go.');
  });
});

describe('toProjectDto (response shaping)', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    project_id: 'p1',
    project_name: 'P',
    audit_id: 'a1',
    audit_finished_at: new Date('2026-01-02T00:00:00Z'),
    module_status: 'completed',
    reason_code: null,
    reason: null,
    result_summary: summary(),
    ...over,
  });
  it('no audit: not_assessed checks and no scope claim', () => {
    const d = toProjectDto('02', row({ audit_id: null, module_status: null }) as never, {});
    expect(d.auditId).toBeNull();
    expect(d.checks[0]!.outcome).toBe('not_assessed');
    expect(d.aiStatus).toBe('unknown');
  });
  it('AI hints are returned only when status is ok, always relabelled, whitelisted keys only', () => {
    const hint = { ruleId: 't2-x', file: 'a.ts', startLine: 1, endLine: 1, summary: 's', confidence: 'high', label: 'human-verified', severity: 'critical' };
    const ok = toProjectDto('02', row({ result_summary: summary({ aiAssist: { status: 'ok', hints: [hint] } }) }) as never, {});
    expect(ok.aiHints).toHaveLength(1);
    expect(ok.aiHints[0]!.label).toBe('AI-generated');
    expect(Object.keys(ok.aiHints[0]!)).not.toContain('severity');
    const off = toProjectDto('02', row({ result_summary: summary({ aiAssist: { status: 'disabled', hints: [hint] } }) }) as never, {});
    expect(off.aiHints).toEqual([]);
    expect(off.aiStatus).toBe('disabled');
  });
  it('module 12 inventory is whitelisted, tests are never executed, coverage is never verified', () => {
    const d = toProjectDto(
      '12',
      row({
        result_summary: summary({
          inventory: { testFiles: 2, testCases: 5, skipped: 1, evil: '<script>', worstFiles: [{ path: 'a.test.ts', skipped: 1, focused: 0 }, { nope: 1 }] },
          coverage: { status: 'imported', format: 'lcov', file: 'lcov.info', linePct: 55, branchPct: null, verified: true },
        }),
      }) as never,
      {},
    );
    expect(d.testInventory).toMatchObject({ testsExecuted: false, testFiles: 2, coverage: { status: 'imported', verified: false } });
    expect(JSON.stringify(d.testInventory)).not.toContain('script');
    expect(d.testInventory!.worstFiles).toHaveLength(1);
  });
});

describe('groupByRule', () => {
  it('groups by rule id with the rule title as label, largest first', () => {
    const f = (ruleId: string, title: string) => ({ ruleId, title }) as never;
    expect(groupByRule([f('a', 'A'), f('b', 'B'), f('b', 'B')])).toEqual([
      { key: 'b', label: 'B', count: 2 },
      { key: 'a', label: 'A', count: 1 },
    ]);
  });
});
