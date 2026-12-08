import { describe, expect, it } from 'vitest';
import { ACCURACY_LIMITATIONS, RecordAccuracyRunsRequestSchema } from './accuracy.js';

const row = {
  runAt: '2026-12-08T08:48:17.530Z', gitSha: 'abcdef1', toolVersions: ['semgrep 1.95.0'], moduleId: '01', split: 'all', language: 'all',
  nPositive: 4, nNegative: null, tp: 3, fp: 1, fn: 1, precision: 0.75, precisionCiLow: 0.3, precisionCiHigh: 0.95,
  recall: 0.75, recallCiLow: 0.3, recallCiHigh: 0.95, corpusVersion: null,
};

describe('accuracy contract', () => {
  it('accepts a consistent row and rejects n != tp + fn, out-of-range values and extra keys', () => {
    expect(RecordAccuracyRunsRequestSchema.safeParse({ rows: [row] }).success).toBe(true);
    expect(RecordAccuracyRunsRequestSchema.safeParse({ rows: [{ ...row, nPositive: 9 }] }).success).toBe(false);
    expect(RecordAccuracyRunsRequestSchema.safeParse({ rows: [{ ...row, precision: 2 }] }).success).toBe(false);
    expect(RecordAccuracyRunsRequestSchema.safeParse({ rows: [{ ...row, extra: 1 }] }).success).toBe(false);
    expect(RecordAccuracyRunsRequestSchema.safeParse({ rows: [] }).success).toBe(false);
  });
  it('limitations text says synthetic and no guarantee, and avoids the banned words', () => {
    const t = ACCURACY_LIMITATIONS.join(' ');
    expect(t).toMatch(/synthetic/i);
    expect(t).toMatch(/not a guarantee/i);
    expect(t).not.toMatch(/\b(secure|compliant|certified)\b/i);
  });
});
