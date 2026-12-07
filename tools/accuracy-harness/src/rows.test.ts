import { describe, expect, it } from 'vitest';
import { matchFixture } from './match.js';
import type { FixtureResult } from './metrics.js';
import { buildRows, countRows, isTotal } from './rows.js';
import { finding, gt, issue } from './match.test.js';

const run = (g: ReturnType<typeof gt>, fs: ReturnType<typeof finding>[]): FixtureResult => ({ groundTruth: g, match: matchFixture(g, fs) });

describe('rows', () => {
  it('splits by language and by split, with N and intervals, and totals per module only', () => {
    const js = gt({ fixture: 'a', language: 'javascript', split: 'dev', issues: [issue({ id: '1' }), issue({ id: '2', line: 50 })] });
    const py = gt({ fixture: 'b', language: 'python', split: 'holdout', issues: [issue({ id: '3' })] });
    const rows = buildRows(
      countRows([
        run(js, [finding({ file: 'src/a.js', line: 10 })]), // 1 TP, 1 FN
        run(py, [finding({ file: 'src/a.js', line: 10 }), finding({ file: 'src/a.js', line: 99 })]), // 1 TP, 1 FP
      ]),
    );
    const jsRow = rows.find((r) => r.language === 'javascript')!;
    expect([jsRow.tp, jsRow.fp, jsRow.fn, jsRow.split]).toEqual([1, 0, 1, 'dev']);
    expect(jsRow.recall!.n).toBe(2);
    expect(jsRow.precision!.n).toBe(1);
    const pyRow = rows.find((r) => r.language === 'python')!;
    expect([pyRow.tp, pyRow.fp, pyRow.fn, pyRow.split]).toEqual([1, 1, 0, 'holdout']);
    const total = rows.find(isTotal)!;
    expect([total.moduleId, total.tp, total.fp, total.fn]).toEqual(['06', 2, 1, 1]);
    expect(total.recall!.n).toBe(3);
    expect(rows.find((r) => r.split === 'holdout' && r.language === 'all')!.tp).toBe(1);
  });
  it('treats a missing split as dev and flags it as defaulted; an explicit split is not defaulted', () => {
    const rows = countRows([run(gt({ issues: [issue({})] }), [finding({ file: 'src/a.js', line: 10 })])]);
    expect(rows[0]).toMatchObject({ split: 'dev', splitDefaulted: true });
    const rows2 = countRows([run(gt({ split: 'dev', issues: [issue({})] }), [])]);
    expect(rows2[0]).toMatchObject({ split: 'dev', splitDefaulted: false });
  });
  it('per-issue split and language override the fixture ones', () => {
    const g = gt({ split: 'dev', issues: [issue({ split: 'holdout', language: 'typescript' })] });
    const rows = countRows([run(g, [])]);
    expect(rows[0]).toMatchObject({ split: 'holdout', language: 'typescript', fn: 1 });
  });
  it('--module filter drops other modules entirely (no misses for unscanned modules)', () => {
    const g = gt({ issues: [issue({ id: '1' }), issue({ id: '2', moduleId: '01', line: 70 })] });
    const rows = countRows([run(g, [finding({ file: 'src/a.js', line: 10 })])], '06');
    expect(rows.map((r) => r.moduleId)).toEqual(['06']);
  });
  it('null intervals when the denominator is zero', () => {
    const rows = buildRows(countRows([run(gt({ kind: 'safe' }), [finding({ file: 'src/a.js', line: 1 })])]));
    const total = rows.find(isTotal)!;
    expect(total.recall).toBeNull();
    expect(total.precision!.value).toBe(0);
  });
});
