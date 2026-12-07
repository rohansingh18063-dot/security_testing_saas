import type { Metrics } from './metrics.js';

export interface Thresholds {
  /** Minimum precision per module (there is no cross-module number). */
  minPrecision: number;
  /** Maximum safe-fixture false-positive rate (findings per safe fixture). */
  maxSafeFpRate: number;
}

/**
 * docs/10-testing-and-qa-plan.md section 3: "precision >= 0.8 on fixtures and FP rate on
 * safe-* <= 5%". The doc sets no recall threshold, so none is gated (recall is only reported).
 * The harness measures the FP rate as findings per safe fixture, so 0.05 effectively means
 * "no findings on a safe fixture" until the corpus is large enough to average over.
 */
export const DEFAULT_THRESHOLDS: Thresholds = { minPrecision: 0.8, maxSafeFpRate: 0.05 };

export interface GateCheck {
  name: string;
  passed: boolean;
  actual: number;
  expected: string;
}

export interface GateResult {
  passed: boolean;
  checks: GateCheck[];
  /** Human-readable reasons, one per failed check. */
  reasons: string[];
}

/**
 * Apply thresholds. A precision check is skipped when it is undefined (nothing reported, so
 * there is nothing to be imprecise about); the safe-fixture check is skipped without safe fixtures.
 */
export function evaluateGates(metrics: Metrics, thresholds: Thresholds = DEFAULT_THRESHOLDS): GateResult {
  const checks: GateCheck[] = [];

  for (const m of metrics.perModule) {
    if (m.precision === null) continue;
    checks.push({
      name: `precision (module ${m.moduleId})`,
      passed: m.precision >= thresholds.minPrecision,
      actual: m.precision,
      expected: `>= ${thresholds.minPrecision}`,
    });
  }

  if (metrics.safe.findingsPerFixture !== null) {
    checks.push({
      name: 'safe-fixture false-positive rate',
      passed: metrics.safe.findingsPerFixture <= thresholds.maxSafeFpRate,
      actual: metrics.safe.findingsPerFixture,
      expected: `<= ${thresholds.maxSafeFpRate}`,
    });
  }

  const reasons = checks
    .filter((c) => !c.passed)
    .map((c) => `${c.name} is ${round(c.actual)}, expected ${c.expected}`);

  return { passed: reasons.length === 0, checks, reasons };
}

const round = (n: number): string => String(Math.round(n * 1000) / 1000);
