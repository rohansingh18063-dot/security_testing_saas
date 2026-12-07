import { describe, expect, it } from 'vitest';
import { CHECK_OUTCOMES, type CheckOutcome } from './outcome.js';
import type { Confidence, Severity } from './finding.js';
import { SCORE_FORMULA_VERSION, computeScores, type ScoreInputModule } from './scores.js';

const SEVS: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
const CONFS: Confidence[] = ['confirmed', 'likely', 'potential', 'fp_candidate'];

// Deterministic PRNG so "property" runs are reproducible (no extra dependency needed).
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function genModules(rnd: () => number): ScoreInputModule[] {
  const n = 1 + Math.floor(rnd() * 4);
  const ids = ['06', '05', '01', '13'];
  return Array.from({ length: n }, (_, i) => ({
    moduleId: ids[i]!,
    checks: Array.from({ length: 1 + Math.floor(rnd() * 4) }, (_, j) => ({
      checkId: `k${j}`,
      outcome: CHECK_OUTCOMES[Math.floor(rnd() * CHECK_OUTCOMES.length)] as CheckOutcome,
      mandatory: rnd() < 0.6,
    })),
    findings: Array.from({ length: Math.floor(rnd() * 4) }, () => ({
      severity: SEVS[Math.floor(rnd() * SEVS.length)]!,
      confidence: CONFS[Math.floor(rnd() * CONFS.length)]!,
    })),
  }));
}

const mod = (
  moduleId: string,
  outcomes: [CheckOutcome, boolean][],
  findings: ScoreInputModule['findings'] = [],
): ScoreInputModule => ({
  moduleId,
  checks: outcomes.map(([outcome, mandatory], i) => ({ checkId: `c${i}`, outcome, mandatory })),
  findings,
});

describe('computeScores basics', () => {
  it('stamps the formula version', () => {
    expect(computeScores({ modules: [] }).formulaVersion).toBe(SCORE_FORMULA_VERSION);
  });

  it('applies severity x confidence weights', () => {
    const s = computeScores({
      modules: [
        mod('06', [['failed', true]], [
          { severity: 'high', confidence: 'confirmed' }, // 10
          { severity: 'medium', confidence: 'likely' }, // 2.1
          { severity: 'low', confidence: 'fp_candidate' }, // 0
        ]),
      ],
    });
    expect(s.modules[0]!.score).toBe(88); // round(100 - 12.1)
  });

  it('gives 100 only with full coverage and no missing mandatory check', () => {
    const s = computeScores({ modules: [mod('06', [['passed', true], ['passed', false]])] });
    expect(s.overall.score).toBe(100);
    expect(s.overall.partial).toBe(false);
    expect(s.readiness).toBe('ready_assessed_scope');
  });

  it('empty modules => no score, not ready', () => {
    const s = computeScores({ modules: [] });
    expect(s.overall.score).toBeNull();
    expect(s.readiness).toBe('not_ready');
  });
});

describe('invariants (docs/10 section 5.5)', () => {
  it('skipped mandatory check => partial and score below 100', () => {
    const s = computeScores({
      modules: [mod('06', [['passed', true], ['passed', false], ['passed', false], ['passed', false], ['not_assessed', true]])],
    });
    expect(s.modules[0]!.partial).toBe(true);
    expect(s.overall.partial).toBe(true);
    expect(s.modules[0]!.score).toBe(99);
    expect(s.overall.score).toBeLessThanOrEqual(99);
  });

  it('all-not-assessed audit => null score and not_ready', () => {
    const s = computeScores({
      modules: [mod('06', [['not_assessed', true], ['not_assessed', false]]), mod('05', [['error', true]])],
    });
    expect(s.overall.score).toBeNull();
    expect(s.modules.every((m) => m.score === null && m.displayed === 'insufficient_coverage')).toBe(true);
    expect(s.readiness).toBe('not_ready');
  });

  it('score hidden below 80% coverage, shown at exactly 80%', () => {
    const four = (o: CheckOutcome): [CheckOutcome, boolean][] => [['passed', false], ['passed', false], ['passed', false], [o, false]];
    const five: [CheckOutcome, boolean][] = [...four('passed'), ['not_assessed', false]]; // 4/5 = 0.8
    const sixOfSeven: [CheckOutcome, boolean][] = [['passed', false], ['passed', false], ['passed', false], ['not_assessed', false]];
    expect(computeScores({ modules: [mod('06', five)] }).modules[0]!.displayed).toBe('score');
    const low = computeScores({ modules: [mod('06', sixOfSeven)] }).modules[0]!; // 3/4 = 0.75
    expect(low.score).toBeNull();
    expect(low.displayed).toBe('insufficient_coverage');
  });

  it('not_applicable is excluded from coverage', () => {
    const s = computeScores({ modules: [mod('06', [['passed', true], ['not_applicable', true], ['not_applicable', false]])] });
    expect(s.modules[0]!.coverage).toBe(1);
    expect(s.modules[0]!.partial).toBe(false);
    expect(s.overall.score).toBe(100);
  });

  it('a module with only not_applicable checks does not drag the overall down', () => {
    const s = computeScores({
      modules: [mod('06', [['passed', true]]), mod('13', [['not_applicable', true]])],
    });
    expect(s.overall.coverage).toBe(1);
    expect(s.overall.score).toBe(100);
  });

  it('overall is capped by criticality-weighted coverage', () => {
    // 06 (weight 1.0) fully covered, 13 (weight 0.7) not assessed: coverage = 1/1.7
    const s = computeScores({
      modules: [mod('06', [['passed', false]]), mod('13', [['not_assessed', false]])],
    });
    expect(s.overall.cap).toBe(58);
    expect(s.overall.score).toBe(58);
  });

  it('failed mandatory check => not_ready', () => {
    const s = computeScores({ modules: [mod('06', [['failed', true]])] });
    expect(s.readiness).toBe('not_ready');
  });

  it('property: random check outcomes never break the invariants', () => {
    const rnd = mulberry32(20240601);
    for (let i = 0; i < 2000; i++) {
      const modules = genModules(rnd);
      const s = computeScores({ modules });
      const planned = modules.flatMap((m) => m.checks.filter((c) => c.outcome !== 'not_applicable'));
      const assessedAll = planned.every((c) => c.outcome === 'passed' || c.outcome === 'failed');
      const mandatoryMissing = planned.some(
        (c) => c.mandatory && c.outcome !== 'passed' && c.outcome !== 'failed',
      );
      const anyMandatoryNotPassed = modules.some((m) =>
        m.checks.some((c) => c.mandatory && c.outcome !== 'passed' && c.outcome !== 'not_applicable'),
      );
      const ctx = JSON.stringify(modules);

      // Skipped mandatory check always sets partial (overall and on the module).
      if (mandatoryMissing) expect(s.overall.partial, ctx).toBe(true);
      // 100 is impossible below full coverage or with any missing mandatory check.
      if (s.overall.score === 100) {
        expect(assessedAll, ctx).toBe(true);
        expect(mandatoryMissing, ctx).toBe(false);
      }
      modules.forEach((m, idx) => {
        const own = m.checks.filter((c) => c.outcome !== 'not_applicable');
        if (s.modules[idx]!.score === 100) {
          expect(own.every((c) => c.outcome === 'passed' || c.outcome === 'failed'), ctx).toBe(true);
        }
      });
      for (const sc of [s.overall.score, ...s.modules.map((m) => m.score)]) {
        if (sc !== null) {
          expect(sc).toBeGreaterThanOrEqual(0);
          expect(sc).toBeLessThanOrEqual(100);
        }
      }
      // Score never exceeds the coverage cap; hidden below 80% module coverage.
      if (s.overall.score !== null) expect(s.overall.score, ctx).toBeLessThanOrEqual(s.overall.cap);
      for (const m of s.modules) {
        if (m.coverage < 0.8) expect(m.score, ctx).toBeNull();
        expect(m.displayed).toBe(m.score === null ? 'insufficient_coverage' : 'score');
      }
      // Readiness is never 'ready' with a failed or unassessed mandatory check.
      if (anyMandatoryNotPassed) expect(s.readiness, ctx).not.toBe('ready_assessed_scope');
      // docs/10 section 5.5: score never 100 if any mandatory check is not passed / not_applicable.
      if (anyMandatoryNotPassed && s.overall.score !== null) expect(s.overall.score, ctx).toBeLessThan(100);
      // No score => not_ready.
      if (s.overall.score === null) expect(s.readiness, ctx).toBe('not_ready');
    }
  });
});
