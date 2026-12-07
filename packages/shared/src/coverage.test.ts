import { describe, expect, it } from 'vitest';
import {
  applyScoreConstraints,
  computeCoverage,
  displayedScoreAllowed,
  isPartialAssessment,
} from './coverage.js';
import type { CheckOutcome, CheckResult } from './outcome.js';

let n = 0;
const check = (outcome: CheckOutcome, mandatory = false): CheckResult => ({
  moduleId: '06',
  checkId: `c${n++}`,
  outcome,
  mandatory,
});
const many = (outcome: CheckOutcome, count: number, mandatory = false) =>
  Array.from({ length: count }, () => check(outcome, mandatory));

describe('computeCoverage', () => {
  it('excludes not_applicable from both assessed and planned', () => {
    const c = computeCoverage([...many('passed', 2), ...many('not_applicable', 5)]);
    expect(c.planned).toBe(2);
    expect(c.assessed).toBe(2);
    expect(c.ratio).toBe(1);
  });

  it('counts passed and failed as assessed; not_assessed and error are not', () => {
    const c = computeCoverage([
      check('passed'),
      check('failed'),
      check('not_assessed'),
      check('error'),
    ]);
    expect(c.assessed).toBe(2);
    expect(c.planned).toBe(4);
    expect(c.ratio).toBe(0.5);
    expect(c.notAssessed).toBe(1);
    expect(c.errored).toBe(1);
  });

  it('returns ratio 0 for an empty or all-not-applicable plan', () => {
    expect(computeCoverage([]).ratio).toBe(0);
    expect(computeCoverage(many('not_applicable', 3)).ratio).toBe(0);
  });

  it('tracks missing mandatory checks', () => {
    const c = computeCoverage([check('passed', true), check('not_assessed', true), check('error', false)]);
    expect(c.mandatoryMissing).toBe(1);
    expect(isPartialAssessment(c)).toBe(true);
  });
});

describe('displayedScoreAllowed', () => {
  it('hides the score below 80% coverage', () => {
    const c = computeCoverage([...many('passed', 79), ...many('not_assessed', 21)]);
    expect(displayedScoreAllowed(c)).toBe(false);
  });

  it('shows the score at exactly 80% coverage', () => {
    const c = computeCoverage([...many('passed', 4), ...many('not_assessed', 1)]);
    expect(c.ratio).toBe(0.8);
    expect(displayedScoreAllowed(c)).toBe(true);
  });

  it('hides the score when nothing is planned', () => {
    expect(displayedScoreAllowed(computeCoverage([]))).toBe(false);
  });
});

describe('applyScoreConstraints', () => {
  it('returns null when the score must be hidden', () => {
    const c = computeCoverage([check('passed'), check('not_assessed')]);
    expect(applyScoreConstraints(90, c)).toBeNull();
  });

  it('makes 100 impossible when coverage is below 100%', () => {
    const c = computeCoverage([...many('passed', 9), check('not_assessed')]);
    expect(c.ratio).toBe(0.9);
    expect(applyScoreConstraints(100, c)).toBe(99);
  });

  it('makes 100 impossible when a mandatory check is missing, even at high coverage', () => {
    const c = computeCoverage([...many('passed', 9), check('error', true)]);
    expect(applyScoreConstraints(100, c)).toBe(99);
  });

  it('allows 100 only at full coverage with all mandatory checks assessed', () => {
    const c = computeCoverage([...many('passed', 5, true), check('not_applicable', true)]);
    expect(applyScoreConstraints(100, c)).toBe(100);
  });

  it('clamps out-of-range raw scores', () => {
    const c = computeCoverage(many('passed', 3));
    expect(applyScoreConstraints(150, c)).toBe(100);
    expect(applyScoreConstraints(-5, c)).toBe(0);
  });
});
