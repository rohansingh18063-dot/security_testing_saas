import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  COMPLEX_FUNCTION_SCORE,
  LARGE_FILE_LINES,
  MAX_QUALITY_FINDINGS,
  parseQualityDocument,
  qualityAdapter,
} from './quality-adapter.js';

const rawText = readFileSync(fileURLToPath(new URL('../quality/samples/quality.json', import.meta.url)), 'utf8');
const ctx = { targetRoot: '/scan' };
const sample = () => JSON.parse(rawText) as Record<string, any>;

describe('qualityAdapter', () => {
  const out = qualityAdapter.parse(rawText, ctx);

  it('is registered for module 09', () => {
    expect(qualityAdapter.name).toBe('quality');
    expect(qualityAdapter.moduleId).toBe('09');
  });

  it('emits one cycle finding for the same loop reported twice, one finding per big file and function above the thresholds', () => {
    expect(out.filter((f) => f.ruleId === 'quality.circular-dependency')).toHaveLength(1);
    expect(out.filter((f) => f.ruleId === 'quality.large-file').map((f) => f.file)).toEqual(['src/big.ts', 'src/legacy/report.ts']);
    expect(out.filter((f) => f.ruleId === 'quality.complex-function')).toHaveLength(2);
    expect(out).toHaveLength(5);
  });

  it('uses only low/info severity, likely confidence and module 09', () => {
    for (const f of out) {
      expect(['low', 'info']).toContain(f.severity);
      expect(f.confidence).toBe('likely');
      expect(f.moduleId).toBe('09');
      expect(f.cwe).toEqual([]);
    }
  });

  it('uses fixed titles and never puts repo text in them', () => {
    expect(new Set(out.map((f) => f.title))).toEqual(
      new Set(['Circular dependency between source files', 'Very large source file', 'Very complex function']),
    );
  });

  it('points the cycle at the smallest path in the loop and lists the files in the description', () => {
    const c = out.find((f) => f.ruleId === 'quality.circular-dependency')!;
    expect(c.file).toBe('src/util/a.ts');
    expect(c.description).toContain('src/util/a.ts -> src/util/b.ts -> src/util/a.ts');
    expect(c.description).toContain('not a bug report');
  });

  it('keeps the line of a complex function and skips scores at or below the threshold', () => {
    const fns = out.filter((f) => f.ruleId === 'quality.complex-function');
    expect(fns[0]).toMatchObject({ file: 'src/legacy/report.ts', line: 88, severity: 'low' });
    expect(fns[0]!.description).toContain('"buildReport"');
    expect(fns.some((f) => f.file === 'src/y.ts')).toBe(false);
    expect(LARGE_FILE_LINES).toBe(1000);
    expect(COMPLEX_FUNCTION_SCORE).toBe(25);
  });

  it('does not report a file of exactly the threshold size', () => {
    const doc = sample();
    doc.metrics.largeFiles = [{ file: 'a.ts', lines: 1000 }];
    doc.metrics.complexFunctions = [{ file: 'a.ts', name: 'f', line: 1, complexity: 25 }];
    doc.depcruiseCycles = [];
    expect(qualityAdapter.parse(doc, ctx)).toEqual([]);
  });

  it('is deterministic', () => {
    expect(qualityAdapter.parse(rawText, ctx)).toEqual(out);
  });
});

describe('parseQualityDocument', () => {
  it('returns DTO-shaped metrics for the sample', () => {
    const r = parseQualityDocument(rawText, ctx);
    expect(r.assessment).toEqual({ metrics: true, cycles: true });
    expect(r.metrics).toMatchObject({
      filesAnalysed: 120,
      circularDependencies: [['src/util/a.ts', 'src/util/b.ts']],
      orphanModules: ['src/orphan.ts'],
    });
    expect(r.metrics!.complexFunctions[0]).toEqual({ file: 'src/legacy/report.ts', name: 'buildReport', complexity: 41 });
    expect(r.truncated).toBe(false);
  });

  it('falls back to madge cycles only when dependency-cruiser failed', () => {
    const doc = sample();
    doc.status.depcruise = 'failed';
    const r = parseQualityDocument(doc, ctx);
    expect(r.cycles).toEqual([['src/p.ts', 'src/q.ts']]);
    expect(r.assessment.cycles).toBe(true);
  });

  it('says cycles were NOT assessed (and reports none) when both cycle tools failed', () => {
    const doc = sample();
    doc.status.depcruise = 'failed';
    doc.status.madgeCircular = 'failed';
    const r = parseQualityDocument(doc, ctx);
    expect(r.assessment.cycles).toBe(false);
    expect(r.cycles).toEqual([]);
    expect(qualityAdapter.parse(doc, ctx).some((f) => f.ruleId === 'quality.circular-dependency')).toBe(false);
  });

  it('says metrics were NOT assessed when the metrics script failed, instead of reporting zero files', () => {
    const doc = sample();
    doc.status.metrics = 'failed';
    doc.metrics = null;
    const r = parseQualityDocument(doc, ctx);
    expect(r.assessment.metrics).toBe(false);
    expect(r.metrics).toBeNull();
    // cycles still reported because that tool did run
    expect(qualityAdapter.parse(doc, ctx)).toHaveLength(1);
  });

  it('passes the truncated flag through', () => {
    const doc = sample();
    doc.metrics.truncated = true;
    expect(parseQualityDocument(doc, ctx).truncated).toBe(true);
  });

  it('accepts depcruise cycles whose entries are plain strings (older output style)', () => {
    const doc = sample();
    doc.depcruiseCycles = [{ from: 'a.ts', to: 'b.ts', cycle: ['b.ts', 'a.ts'] }];
    expect(parseQualityDocument(doc, ctx).cycles).toEqual([['a.ts', 'b.ts']]);
  });

  it('reports a file that imports itself as a one-file loop', () => {
    const doc = sample();
    doc.depcruiseCycles = [{ from: 'a.ts', to: 'a.ts', cycle: [] }];
    const out = qualityAdapter.parse(doc, ctx).filter((f) => f.ruleId === 'quality.circular-dependency');
    expect(out).toHaveLength(1);
    expect(out[0]!.description).toContain('imports itself');
  });
});

describe('qualityAdapter robustness', () => {
  it.each([['', 'empty string'], ['not json', 'bad json'], ['[]', 'array'], ['null', 'null'], ['{}', 'empty object'], ['42', 'number']])(
    'never throws and returns [] for %s (%s)',
    (raw) => {
      expect(() => qualityAdapter.parse(raw, ctx)).not.toThrow();
      expect(qualityAdapter.parse(raw, ctx)).toEqual([]);
    },
  );

  it('skips malformed entries and unsafe paths instead of failing', () => {
    const doc = sample();
    doc.metrics.largeFiles = [null, { file: 5, lines: 2000 }, { file: '../etc/passwd', lines: 2000 }, { file: '/abs/outside.ts', lines: 2000 }, { file: 'ok.ts', lines: 2000 }];
    doc.metrics.complexFunctions = [{ file: 'ok.ts', name: 7, line: 'x', complexity: 99 }, 'junk'];
    doc.depcruiseCycles = [null, { from: '../x', to: 'y', cycle: [] }, 5];
    const out = qualityAdapter.parse(doc, ctx);
    expect(out.filter((f) => f.ruleId === 'quality.large-file').map((f) => f.file)).toEqual(['ok.ts']);
    const fn = out.find((f) => f.ruleId === 'quality.complex-function')!;
    expect(fn.line).toBeUndefined();
    expect(fn.description).toContain('"<anonymous>"');
    expect(out.some((f) => f.ruleId === 'quality.circular-dependency')).toBe(false);
  });

  it('strips control characters from function names and drops paths that contain them', () => {
    const doc = sample();
    doc.metrics.largeFiles = [{ file: 'bad\nname.ts', lines: 5000 }];
    doc.metrics.complexFunctions = [{ file: 'a.ts', name: 'evil\u0000\u001b[31mname', line: 1, complexity: 40 }];
    const out = qualityAdapter.parse(doc, ctx);
    expect(out.some((f) => f.ruleId === 'quality.large-file')).toBe(false);
    const fn = out.find((f) => f.ruleId === 'quality.complex-function')!;
    // eslint-disable-next-line no-control-regex
    expect(/[\u0000-\u001f]/.test(fn.description ?? '')).toBe(false);
  });

  it('caps the number of findings', () => {
    const doc = sample();
    doc.metrics.largeFiles = Array.from({ length: 1000 }, (_, i) => ({ file: `f${i}.ts`, lines: 2000 + i }));
    doc.metrics.complexFunctions = Array.from({ length: 1000 }, (_, i) => ({ file: `g${i}.ts`, name: 'f', line: 1, complexity: 30 + i }));
    doc.depcruiseCycles = Array.from({ length: 1000 }, (_, i) => ({ from: `c${i}.ts`, to: `d${i}.ts`, cycle: [`d${i}.ts`, `c${i}.ts`] }));
    const out = qualityAdapter.parse(doc, ctx);
    expect(out.length).toBeLessThanOrEqual(MAX_QUALITY_FINDINGS);
    expect(out.filter((f) => f.ruleId === 'quality.large-file')).toHaveLength(200);
    expect(out.filter((f) => f.ruleId === 'quality.circular-dependency')).toHaveLength(200);
  });

  it('never claims a bug or a vulnerability in any text', () => {
    for (const f of qualityAdapter.parse(rawText, ctx)) {
      expect(`${f.title} ${f.description}`).not.toMatch(/vulnerab|exploit|secure\b/i);
    }
  });
});
