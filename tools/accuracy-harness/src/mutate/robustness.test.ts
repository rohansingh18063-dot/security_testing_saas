import { describe, expect, it } from 'vitest';
import type { NormalizedFinding } from '@audit/shared';
import type { GroundTruth } from '../match.js';
import type { CaseRecord } from './generate.js';
import { computeRobustness, detectKind, type DetectionMap } from './robustness.js';
import { renderMutationReport, fmt } from './report.js';
import { wilson } from '../wilson.js';

const mk = (id: string, category: string, aff: Record<string, boolean>): CaseRecord => ({
  fixture: 'f',
  id,
  category,
  file: 'a.js',
  language: 'javascript',
  origLine: 10,
  variants: Object.fromEntries([['identity', { line: 10, affected: false }], ...Object.entries(aff).map(([k, a]) => [k, { line: 10, affected: a }])]),
});
const hit = (rule = 'r.one') => ({ detected: true, ruleId: rule });
const miss = { detected: false };

describe('robustness math', () => {
  const cases = [
    mk('1', 'xss', { quotes: true, comments: true }),
    mk('2', 'xss', { quotes: true, comments: false }),
    mk('3', 'xss', { quotes: false, comments: false }), // missed originally
    mk('4', 'sqli', { quotes: true, comments: true }),
  ];
  const det: DetectionMap = {
    identity: { 'f:1': hit('r.xss'), 'f:2': hit('r.xss'), 'f:3': miss, 'f:4': hit('r.sql') },
    quotes: { 'f:1': miss, 'f:2': hit('r.xss'), 'f:3': hit('r.xss'), 'f:4': miss },
    comments: { 'f:1': hit(), 'f:2': miss, 'f:3': miss, 'f:4': hit() },
  };
  const r = computeRobustness(cases, det, ['identity', 'quotes', 'comments']);

  it('robustness uses originally detected cases only and reports touched and all separately with Wilson CIs', () => {
    const q = r.kinds.find((k) => k.kind === 'quotes')!;
    expect(q.origDetected).toBe(3);
    expect(q.affected).toMatchObject({ k: 1, n: 3 }); // case 1 lost, 2 kept, 4 lost
    expect(q.affected.ci).toEqual(wilson(1, 3));
    expect(q.all).toMatchObject({ k: 1, n: 3 });
    expect(q.newlyDetected).toBe(1); // case 3 was missed originally and found in the mutant
    expect(q.recall).toMatchObject({ k: 2, n: 4 });
    const c = r.kinds.find((k) => k.kind === 'comments')!;
    expect(c.affected).toMatchObject({ k: 2, n: 2 }); // case 2 is detected originally but untouched -> not in the touched denominator
    expect(c.all).toMatchObject({ k: 2, n: 3 });
  });

  it('control recall and per-class rows', () => {
    expect(r.origRecall).toMatchObject({ k: 3, n: 4 });
    const xss = r.classes.find((c) => c.category === 'xss')!;
    expect(xss.recallOrig).toMatchObject({ k: 2, n: 3 });
    expect(xss.pooledAffected).toMatchObject({ k: 2, n: 3 }); // quotes: 1 kept of 2 touched; comments: 1 of 1
    expect(xss.byKind['quotes']).toMatchObject({ k: 1, n: 2 });
  });

  it('attributes lost detections to the rule that found them originally, per kind', () => {
    expect(r.breaks).toEqual({ 'r.xss': { quotes: 1 }, 'r.sql': { quotes: 1 } });
    expect(r.lost.map((l) => `${l.key}/${l.kind}`).sort()).toEqual(['f:1/quotes', 'f:4/quotes']);
  });

  it('a kind that was not scanned is absent, and N = 0 is "not measured" rather than a number', () => {
    const r2 = computeRobustness(cases, { identity: det.identity! }, ['identity', 'quotes']);
    expect(r2.kinds).toEqual([]);
    const empty = computeRobustness([mk('9', 'x', { quotes: true })], { identity: { 'f:9': miss }, quotes: { 'f:9': miss } }, ['identity', 'quotes']);
    expect(empty.kinds[0]!.affected.ci).toBeNull();
    expect(fmt(empty.kinds[0]!.affected)).toBe('not measured (N=0)');
  });

  it('detectKind matches per fixture using the path prefix and moved lines', () => {
    const gt: GroundTruth = {
      fixture: 'f',
      kind: 'vulnerable',
      language: 'javascript',
      issues: [
        { id: 'A', moduleId: '01', category: 'xss', file: 'src/a.js', line: 40, severity: 'high', confirmed: true },
        { id: 'B', moduleId: '01', category: 'xss', file: 'src/a.js', line: 60, severity: 'high', confirmed: true },
      ],
      lookAlikes: [],
    };
    const f = (file: string, line: number): NormalizedFinding => ({ scanner: 'semgrep', scannerVersion: '1', ruleId: 'r.x', moduleId: '01', title: 't', severity: 'high', confidence: 'likely', file, line }) as NormalizedFinding;
    const d = detectKind([gt], [f('f/src/a.js', 41), f('other/src/a.js', 60)]);
    expect(d['f:A']).toEqual({ detected: true, ruleId: 'r.x' });
    expect(d['f:B']).toEqual({ detected: false });
  });

  it('a finding in the same file within 10 lines but outside the tolerance is a near miss, not a clean loss', () => {
    const gt: GroundTruth = { fixture: 'f', kind: 'vulnerable', language: 'javascript', issues: [
      { id: 'A', moduleId: '01', category: 'csrf', file: 'src/a.js', line: 47, severity: 'high', confirmed: true },
      { id: 'B', moduleId: '01', category: 'csrf', file: 'src/b.js', line: 47, severity: 'high', confirmed: true },
    ], lookAlikes: [] };
    const f = (file: string, line: number): NormalizedFinding => ({ scanner: 'semgrep', scannerVersion: '1', ruleId: 'r.x', moduleId: '01', title: 't', severity: 'high', confidence: 'likely', file, line }) as NormalizedFinding;
    const d = detectKind([gt], [f('f/src/a.js', 43), f('f/src/b.js', 90)]);
    expect(d['f:A']).toEqual({ detected: false, nearMiss: true });
    expect(d['f:B']).toEqual({ detected: false });
    const cs = [mk('A', 'csrf', { comments: true }), mk('B', 'csrf', { comments: true })].map((c) => ({ ...c, fixture: 'f' }));
    const r3 = computeRobustness(cs, { identity: { 'f:A': hit('r.c'), 'f:B': hit('r.c') }, comments: d }, ['identity', 'comments']);
    expect(r3.kinds[0]!.affected).toMatchObject({ k: 0, n: 2 });
    expect(r3.kinds[0]!.affectedLenient).toMatchObject({ k: 1, n: 2 });
    expect(r3.breaks).toEqual({ 'r.c': { comments: 1 } });
    expect(r3.lost.map((l) => l.nearMiss)).toEqual([true, false]);
  });

  it('the rendered report states N and intervals and the caveats', () => {
    const md = renderMutationReport({
      manifest: { generatedAt: 'x', kinds: ['identity', 'quotes'], python: { available: false, version: null }, cases, files: [], dropped: [], holdoutBlocksStripped: 2, skippedFiles: [] },
      result: r,
      notScanned: ['combo'],
      scannerVersions: ['semgrep 1.95.0'],
      generatedAt: 'now',
    });
    expect(md).toContain('0.33 [0.06, 0.79] (1/3)');
    expect(md).toContain('NOT available');
    expect(md).toContain('NOT scanned (no output found): combo');
    expect(md).toContain('not independent');
  });
});
