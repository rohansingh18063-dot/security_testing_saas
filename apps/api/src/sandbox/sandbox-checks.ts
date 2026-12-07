import type { CoverageSummary, SandboxRunStatus, TestSummary } from '@audit/shared';

/**
 * Module 12 (Test audit) EXECUTE-mode check outcomes derived from a Mode B run. Pure function: the deterministic
 * engine owns outcomes, no AI is involved. Static Module 12 checks are owned by another builder; these three ids
 * are proposed additions (see integration note) and only exist when a Mode B run happened.
 *
 * Rules (docs/10 coverage invariants):
 *  - A run that never executed tests produces 'not_assessed', NEVER 'passed'.
 *  - An infrastructure 'error' / 'refused' says nothing about the code: 'error' / 'not_assessed'.
 *  - 'passed' for tests_pass needs a parsed report with total > 0 and no failed/errored cases. Exit code 0
 *    alone is not enough (a script like `echo ok` would pass), so without a report it is 'not_assessed'.
 *  - coverage_measured only records that coverage WAS measured; it never turns a low number into a pass/fail
 *    (no threshold is invented here: TODO(owner decision) threshold policy lives in Module 21 readiness policy).
 */
export type ExecOutcome = 'passed' | 'failed' | 'not_assessed' | 'error';

export interface ExecCheckResult {
  checkId: 'tests_executed' | 'tests_pass' | 'coverage_measured';
  outcome: ExecOutcome;
  /** Reason code, shown through a plain-language lookup in the web app. */
  reason: string;
}

export function deriveExecuteChecks(input: {
  status: SandboxRunStatus;
  testPhaseRequested: boolean;
  testPhaseExitCode: number | null;
  tests: TestSummary | null;
  coverage: CoverageSummary | null;
}): ExecCheckResult[] {
  const { status, tests, coverage } = input;

  if (status === 'refused' || status === 'queued' || status === 'running') {
    return all('not_assessed', status === 'refused' ? 'gate_closed' : 'run_not_finished');
  }
  if (status === 'error') return all('error', 'sandbox_infrastructure_error');
  if (status === 'policy_violation') {
    // The sandbox stopped the run. Not a statement about test quality.
    return all('not_assessed', 'sandbox_policy_stopped_run');
  }
  if (!input.testPhaseRequested) return all('not_assessed', 'test_phase_not_requested');
  if (status === 'timed_out' && tests === null) return all('not_assessed', 'timed_out_before_report');

  const executed: ExecCheckResult =
    input.testPhaseExitCode === null && tests === null
      ? { checkId: 'tests_executed', outcome: 'not_assessed', reason: 'test_phase_did_not_finish' }
      : { checkId: 'tests_executed', outcome: 'passed', reason: tests ? 'report_parsed' : 'ran_without_report' };

  let pass: ExecCheckResult;
  if (tests === null) {
    pass = { checkId: 'tests_pass', outcome: 'not_assessed', reason: 'no_test_report_found' };
  } else if (tests.total === 0) {
    pass = { checkId: 'tests_pass', outcome: 'not_assessed', reason: 'report_had_zero_tests' };
  } else if (tests.failed > 0 || tests.errored > 0) {
    pass = { checkId: 'tests_pass', outcome: 'failed', reason: 'failing_tests' };
  } else if (tests.truncated) {
    // Report was larger than our parse cap: we saw part of it, so we cannot claim all passed.
    pass = { checkId: 'tests_pass', outcome: 'not_assessed', reason: 'report_truncated' };
  } else {
    pass = { checkId: 'tests_pass', outcome: 'passed', reason: 'all_reported_tests_passed' };
  }

  const cov: ExecCheckResult =
    coverage === null || coverage.linesFound === 0
      ? { checkId: 'coverage_measured', outcome: 'not_assessed', reason: 'no_coverage_report' }
      : { checkId: 'coverage_measured', outcome: 'passed', reason: 'coverage_report_parsed' };

  return [executed, pass, cov];
}

function all(outcome: ExecOutcome, reason: string): ExecCheckResult[] {
  return (['tests_executed', 'tests_pass', 'coverage_measured'] as const).map((checkId) => ({ checkId, outcome, reason }));
}
