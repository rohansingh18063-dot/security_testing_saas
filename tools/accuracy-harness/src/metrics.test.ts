import { describe, expect, it } from 'vitest';
import { matchFixture } from './match.js';
import { computeMetrics, type FixtureResult } from './metrics.js';
import { finding, gt, issue } from './match.test.js';

const run = (g: ReturnType<typeof gt>, fs: ReturnType<typeof finding>[]): FixtureResult => ({
  groundTruth: g,
  match: matchFixture(g, fs),
});

describe('computeMetrics', () => {
  it('computes TP, FP, FN, precision and recall per module', () => {
    const g = gt({
      issues: [
        issue({ id: '1', line: 10 }),
        issue({ id: '2', line: 50 }),
        issue({ id: '3', moduleId: '01', line: 5 }),
      ],
    });
    const m = computeMetrics([
      run(g, [
        finding({ file: 'src/a.js', line: 10 }), // TP (06)
        finding({ file: 'src/a.js', line: 200 }), // FP (06)
        finding({ moduleId: '01', file: 'src/a.js', line: 5 }), // TP (01)
      ]),
    ]);
    const m06 = m.perModule.find((x) => x.moduleId === '06')!;
    expect(m06).toMatchObject({ truePositives: 1, falsePositives: 1, falseNegatives: 1 });
    expect(m06.precision).toBeCloseTo(0.5);
    expect(m06.recall).toBeCloseTo(0.5);
    const m01 = m.perModule.find((x) => x.moduleId === '01')!;
    expect(m01.precision).toBe(1);
    expect(m01.recall).toBe(1);
    expect('overall' in m).toBe(false);
  });

  it('excludes unconfirmed issues from recall and reports them separately', () => {
    const g = gt({ issues: [issue({ id: 'c' }), issue({ id: 'u', confirmed: false, line: 100 })] });
    const m = computeMetrics([run(g, [finding({ file: 'src/a.js', line: 10 })])]);
    expect(m.perModule[0]!.recall).toBe(1);
    expect(m.perModule[0]!.unconfirmedMissed).toBe(1);
    expect(m.perModule[0]!.falseNegatives).toBe(0);
  });

  it('does not count a finding on an unconfirmed issue as a false positive or a true positive', () => {
    const g = gt({ issues: [issue({ confirmed: false })] });
    const m = computeMetrics([run(g, [finding({ file: 'src/a.js', line: 10 })])]);
    expect(m.perModule[0]).toMatchObject({ truePositives: 0, falsePositives: 0, unconfirmedMatched: 1 });
    expect(m.perModule[0]!.precision).toBeNull();
    expect(m.perModule[0]!.recall).toBeNull();
  });

  it('counts look-alike hits inside false positives and separately', () => {
    const g = gt({
      kind: 'safe',
      lookAlikes: [{ id: 'L', moduleId: '06', file: 'src/a.js', line: 5, why: 'x' }],
    });
    const m = computeMetrics([run(g, [finding({ file: 'src/a.js', line: 5 })])]);
    expect(m.perModule[0]!.falsePositives).toBe(1);
    expect(m.perModule[0]!.lookAlikeHits).toBe(1);
  });

  it('computes findings per safe fixture', () => {
    const safe = gt({ kind: 'safe' });
    const m = computeMetrics([
      run(safe, [finding({ file: 'a', line: 1 }), finding({ file: 'b', line: 1 })]),
      run(safe, []),
      run(gt({ issues: [issue({})] }), [finding({ file: 'zzz', line: 1 })]), // vulnerable: not counted
    ]);
    expect(m.safe).toEqual({ fixtures: 2, findings: 2, findingsPerFixture: 1 });
  });

  it('returns null safe rate with no safe fixtures', () => {
    expect(computeMetrics([]).safe.findingsPerFixture).toBeNull();
  });
});
