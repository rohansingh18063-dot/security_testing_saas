// Written, NOT run. Module 12 execute-mode outcomes: unassessed is never passed.
import { describe, expect, it } from 'vitest';
import { deriveExecuteChecks } from './sandbox-checks';
import type { TestSummary } from '@audit/shared';

const tests = (o: Partial<TestSummary> = {}): TestSummary => ({
  format: 'junit', total: 10, passed: 10, failed: 0, errored: 0, skipped: 0, durationMs: 5, failedNames: [], truncated: false, ...o,
});
const base = { testPhaseRequested: true, testPhaseExitCode: 0, coverage: null };
const by = (r: ReturnType<typeof deriveExecuteChecks>, id: string) => r.find((x) => x.checkId === id)!;

describe('deriveExecuteChecks', () => {
  it('refused / queued / running / policy_violation never pass anything', () => {
    for (const status of ['refused', 'queued', 'running', 'policy_violation'] as const) {
      expect(deriveExecuteChecks({ ...base, status, tests: tests() }).every((c) => c.outcome === 'not_assessed')).toBe(true);
    }
  });
  it('infrastructure error is error, not failed', () => {
    expect(deriveExecuteChecks({ ...base, status: 'error', tests: null }).every((c) => c.outcome === 'error')).toBe(true);
  });
  it('exit code 0 without a report is NOT a pass', () => {
    const r = deriveExecuteChecks({ ...base, status: 'completed', tests: null });
    expect(by(r, 'tests_pass').outcome).toBe('not_assessed');
  });
  it('zero tests in report is not a pass', () => {
    expect(by(deriveExecuteChecks({ ...base, status: 'completed', tests: tests({ total: 0, passed: 0 }) }), 'tests_pass').outcome).toBe('not_assessed');
  });
  it('failing or erroring tests fail the check', () => {
    expect(by(deriveExecuteChecks({ ...base, status: 'failed_phase', tests: tests({ failed: 1, passed: 9 }) }), 'tests_pass').outcome).toBe('failed');
    expect(by(deriveExecuteChecks({ ...base, status: 'failed_phase', tests: tests({ errored: 1, passed: 9 }) }), 'tests_pass').outcome).toBe('failed');
  });
  it('truncated report cannot claim all passed', () => {
    expect(by(deriveExecuteChecks({ ...base, status: 'completed', tests: tests({ truncated: true }) }), 'tests_pass').outcome).toBe('not_assessed');
  });
  it('a complete clean report passes; coverage only records that it was measured', () => {
    const cov = { format: 'lcov' as const, linesFound: 10, linesHit: 1, branchesFound: 0, branchesHit: 0, functionsFound: 0, functionsHit: 0, fileCount: 1 };
    const r = deriveExecuteChecks({ ...base, status: 'completed', tests: tests(), coverage: cov });
    expect(by(r, 'tests_pass').outcome).toBe('passed');
    expect(by(r, 'coverage_measured').outcome).toBe('passed'); // 10% coverage is still just "measured"
  });
  it('timed out before any report is not_assessed', () => {
    expect(deriveExecuteChecks({ ...base, status: 'timed_out', testPhaseExitCode: null, tests: null }).every((c) => c.outcome === 'not_assessed')).toBe(true);
  });
});
