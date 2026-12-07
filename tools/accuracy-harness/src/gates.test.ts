import { describe, expect, it } from 'vitest';
import { DEFAULT_THRESHOLDS, evaluateGates } from './gates.js';
import type { Metrics, ModuleMetrics } from './metrics.js';

const mod = (moduleId: string, tp: number, fp: number): ModuleMetrics => ({
  moduleId,
  truePositives: tp,
  falsePositives: fp,
  lookAlikeHits: 0,
  falseNegatives: 0,
  unconfirmedMatched: 0,
  unconfirmedMissed: 0,
  precision: tp + fp === 0 ? null : tp / (tp + fp),
  recall: null,
});

const metrics = (perModule: ModuleMetrics[], safe: Metrics['safe']): Metrics => ({
  perModule,
  safe,
});

const noSafe = { fixtures: 0, findings: 0, findingsPerFixture: null };

describe('evaluateGates', () => {
  it('uses the doc 10 thresholds by default', () => {
    expect(DEFAULT_THRESHOLDS).toEqual({ minPrecision: 0.8, maxSafeFpRate: 0.05 });
  });

  it('passes at exactly 0.8 precision', () => {
    const r = evaluateGates(metrics([mod('06', 4, 1)], noSafe));
    expect(r.passed).toBe(true);
    expect(r.reasons).toEqual([]);
  });

  it('fails below 0.8 precision and names the module', () => {
    const r = evaluateGates(metrics([mod('01', 3, 2)], noSafe));
    expect(r.passed).toBe(false);
    expect(r.reasons).toHaveLength(1);
    expect(r.reasons[0]).toContain('module 01');
  });

  it('skips precision when nothing was reported', () => {
    const r = evaluateGates(metrics([mod('05', 0, 0)], noSafe));
    expect(r.checks).toHaveLength(0);
    expect(r.passed).toBe(true);
  });

  it('fails when a safe fixture has findings', () => {
    const r = evaluateGates(metrics([], { fixtures: 1, findings: 1, findingsPerFixture: 1 }));
    expect(r.passed).toBe(false);
    expect(r.reasons[0]).toContain('safe-fixture');
  });

  it('passes with zero findings on safe fixtures', () => {
    const r = evaluateGates(metrics([], { fixtures: 3, findings: 0, findingsPerFixture: 0 }));
    expect(r.passed).toBe(true);
  });

  it('honours custom thresholds', () => {
    const r = evaluateGates(metrics([mod('06', 1, 1)], noSafe), { minPrecision: 0.5, maxSafeFpRate: 0 });
    expect(r.passed).toBe(true);
  });
});
