import { describe, expect, it } from 'vitest';
import {
  baseline,
  labelFindings,
  repeatability,
  summarizeFeedback,
  triageEffect,
  type MetricFinding,
  type SuggestionRecord,
  type TruthIssue,
} from './metrics.js';

// Written, not run. Tiny synthetic data, no fixtures needed.
const f = (key: string, file: string, line: number, moduleId = '01'): MetricFinding => ({ key, moduleId, file, line, title: key });
const issues: TruthIssue[] = [
  { id: 'I1', moduleId: '01', file: 'a.js', line: 10, confirmed: true },
  { id: 'I2', moduleId: '01', file: 'b.js', line: 20, confirmed: false },
  { id: 'I3', moduleId: '05', file: 'package-lock.json', package: 'lodash', confirmed: true },
];

describe('labelFindings', () => {
  it('matches within 3 lines, treats extras as false positives, unconfirmed as neutral', () => {
    const fs = [f('k1', 'a.js', 12), f('k2', 'a.js', 11), f('k3', 'b.js', 20), f('k4', 'c.js', 1)];
    const l = labelFindings(fs, issues);
    expect(l.get('k1')).toBe('tp');
    expect(l.get('k2')).toBe('fp'); // issue I1 already used
    expect(l.get('k3')).toBe('unconfirmed');
    expect(l.get('k4')).toBe('fp');
  });
  it('matches dependencies by directory and package token, ignoring lines', () => {
    const dep: MetricFinding = { key: 'd', moduleId: '05', file: 'package.json', line: null, title: 'lodash 4.17.15 prototype pollution' };
    expect(labelFindings([dep], issues).get('d')).toBe('tp');
    const other: MetricFinding = { ...dep, key: 'e', title: 'lodash-es advisory' };
    expect(labelFindings([other], issues).get('e')).toBe('fp');
  });
});

describe('triageEffect', () => {
  const fs = [f('tp1', 'a.js', 10), f('fp1', 'x.js', 1), f('fp2', 'y.js', 1), f('fp3', 'z.js', 1), f('s6', 'k.js', 1, '06')];
  const labels = labelFindings(fs, issues);
  const s = (key: string, suggestion: SuggestionRecord['suggestion']): SuggestionRecord => ({ key, suggestion, confidence: 'high' });

  it('computes FP reduction, abstention and the hypothetical precision', () => {
    const e = triageEffect(fs, labels, [s('tp1', 'likely_real'), s('fp1', 'likely_false_positive'), s('fp2', 'needs_review'), s('fp3', 'likely_real')]);
    expect(baseline(labels)).toMatchObject({ tp: 1, fp: 4 }); // s6 (module 06) is an FP too: no matching issue
    expect(e.fpReductionRate).toBeCloseTo(1 / 4); // 4 FPs total, one hidden
    expect(e.fpReductionRateEligible).toBeCloseTo(1 / 3); // 3 AI-eligible FPs
    expect(e.realIssuesWronglyFlagged).toBe(0);
    expect(e.noSuggestion.fp).toBe(1); // module 06 never reaches the model
    expect(e.abstentionRate).toBeCloseTo(1 / 4);
    expect(e.precisionAfter).toBeCloseTo(1 / (1 + 3));
  });

  it('SAFETY: reports every real issue the AI would have hidden', () => {
    const e = triageEffect(fs, labels, [s('tp1', 'likely_false_positive')]);
    expect(e.realIssuesWronglyFlagged).toBe(1);
    expect(e.realIssueMissRate).toBe(1);
  });

  it('missing suggestions are counted separately, never as hidden', () => {
    const e = triageEffect(fs, labels, []);
    expect(e.fpReductionRate).toBe(0);
    expect(e.noSuggestion).toEqual({ tp: 1, fp: 4 });
  });
});

describe('repeatability', () => {
  const run = (...v: SuggestionRecord['suggestion'][]): SuggestionRecord[] => v.map((suggestion, i) => ({ key: `k${i}`, suggestion, confidence: 'medium' }));
  it('needs at least two runs', () => {
    expect(repeatability([run('likely_real')]).unanimousRate).toBeNull();
  });
  it('measures unanimity, modal agreement and the dangerous flip', () => {
    const r = repeatability([
      run('likely_real', 'likely_false_positive', 'needs_review'),
      run('likely_real', 'likely_real', 'needs_review'),
      run('likely_real', 'likely_false_positive', 'likely_real'),
    ]);
    expect(r.comparable).toBe(3);
    expect(r.unanimousRate).toBeCloseTo(1 / 3);
    expect(r.criticalFlipRate).toBeCloseTo(1 / 3); // k1 flips between likely_fp and likely_real
    expect(r.meanModalAgreement).toBeCloseTo((1 + 2 / 3 + 2 / 3) / 3);
  });
  it('compares only findings present in every run', () => {
    const r = repeatability([run('likely_real', 'likely_real'), run('likely_real')]);
    expect(r.comparable).toBe(1);
  });
});

describe('summarizeFeedback', () => {
  it('computes thumbs-down and wrong-verdict rates', () => {
    const s = summarizeFeedback([
      { suggestion: 'likely_false_positive', rating: 'down', reason: 'wrong_verdict' },
      { suggestion: 'likely_real', rating: 'up', reason: null },
      { suggestion: null, rating: 'down', reason: 'unclear' },
    ]);
    expect(s.thumbsDownRate).toBeCloseTo(2 / 3);
    expect(s.wrongVerdictRate).toBeCloseTo(1 / 2);
    expect(s.bySuggestion.none).toEqual({ total: 1, down: 1 });
  });
});
