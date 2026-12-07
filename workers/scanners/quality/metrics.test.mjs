// Tests for metrics.mjs (plain ESM so the scanners tsconfig does not need allowJs).
// Written, not run. Needs the `typescript` package to be resolvable from this folder (it is a
// devDependency of workers/scanners).
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyseSource, collectMetrics, countLines, LIMITS } from './metrics.mjs';

const byName = (r) => Object.fromEntries(r.functions.map((f) => [f.name, f]));

describe('countLines', () => {
  it('counts lines like an editor', () => {
    expect(countLines('')).toBe(0);
    expect(countLines('a')).toBe(1);
    expect(countLines('a\n')).toBe(1);
    expect(countLines('a\nb')).toBe(2);
    expect(countLines('a\n\n')).toBe(2);
  });
});

describe('analyseSource: imports', () => {
  const src = [
    '', // line 1 blank so line numbers are easy to read below
    "import a from './a';",
    'import type { T } from "./types";',
    "export * from './re';",
    "const x = require('cjs-mod');",
    "async function f() { const m = await import('./dyn'); }",
    "const notAnImport = foo('./not-an-import');",
    'const y = require(variable);',
  ].join('\n');
  const r = analyseSource(src, 'x.ts');

  it('records the first line of each static import, re-export, require and dynamic import', () => {
    expect(Object.fromEntries(r.imports)).toEqual({
      './a': 2,
      './types': 3,
      './re': 4,
      'cjs-mod': 5,
      './dyn': 6,
    });
  });

  it('ignores non-literal requires and unrelated calls', () => {
    expect(r.imports.has('./not-an-import')).toBe(false);
    expect(r.imports.size).toBe(5);
  });

  it('keeps the first line when a module is imported twice', () => {
    const t = analyseSource("import a from './m';\nimport b from './m';", 'y.ts');
    expect(t.imports.get('./m')).toBe(1);
  });
});

describe('analyseSource: complexity', () => {
  it('counts branches per function and names functions', () => {
    const r = analyseSource(
      [
        'function g(a, b) { if (a && b) { for (;;) {} } else if (a || b) {} return a ? 1 : 2; }',
        'const h = () => { switch (1) { case 1: break; case 2: break; default: break; } try {} catch (e) {} };',
        'class C { m() { while (true) {} } constructor() {} }',
        'function plain() {}',
      ].join('\n'),
      'c.ts',
    );
    const f = byName(r);
    // 1 + if + && + for + else-if + || + ternary
    expect(f.g.complexity).toBe(7);
    // 1 + two cases (default is free) + catch
    expect(f.h.complexity).toBe(4);
    expect(f.m.complexity).toBe(2);
    expect(f.constructor.complexity).toBe(1);
    expect(f.plain.complexity).toBe(1);
  });

  it('does not add a nested function to its parent', () => {
    const r = analyseSource('function outer() { if (1) {} const inner = () => { if (2) {} if (3) {} }; }', 'n.ts');
    const f = byName(r);
    expect(f.outer.complexity).toBe(2);
    expect(f.inner.complexity).toBe(3);
  });

  it('reports 1-based start lines and <anonymous> for unnamed callbacks', () => {
    const r = analyseSource('\n\nsetTimeout(function () { if (1) {} }, 1);', 'a.js');
    expect(r.functions).toEqual([{ name: '<anonymous>', line: 3, complexity: 2 }]);
  });

  it('parses TSX', () => {
    const r = analyseSource('const C = () => <div>{x ? 1 : 2}</div>;', 'c.tsx');
    expect(byName(r).C.complexity).toBe(2);
  });

  it('strips control characters from names and caps their length', () => {
    const r = analyseSource(`const o = { ['${'a'.repeat(300)}']: () => {} };`, 'k.ts');
    expect(r.functions[0].name.length).toBeLessThanOrEqual(LIMITS.maxNameLength);
  });

  it('does not execute code in the source', () => {
    globalThis.__metricsTestSideEffect = false;
    analyseSource('globalThis.__metricsTestSideEffect = true; require("child_process").execSync("echo x");', 'e.js');
    expect(globalThis.__metricsTestSideEffect).toBe(false);
  });
});

describe('collectMetrics', () => {
  it('walks a directory with exclusions, line counts and thresholds', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'quality-metrics-'));
    try {
      await mkdir(path.join(root, 'src'), { recursive: true });
      await mkdir(path.join(root, 'node_modules', 'dep'), { recursive: true });
      await writeFile(path.join(root, 'src', 'a.ts'), "import b from './b';\nexport const a = 1;\n");
      await writeFile(path.join(root, 'src', 'b.ts'), 'export const b = 2;\n');
      await writeFile(path.join(root, 'src', 'big.ts'), 'export const x = 1;\n'.repeat(600));
      await writeFile(path.join(root, 'src', 'types.d.ts'), 'export type T = string;\n');
      await writeFile(path.join(root, 'src', 'bundle.min.js'), 'var a=1;');
      await writeFile(path.join(root, 'src', 'tool.py'), 'print(1)\n');
      await writeFile(path.join(root, 'src', 'notes.txt'), 'not source\n');
      await writeFile(path.join(root, 'node_modules', 'dep', 'index.js'), 'module.exports = 1;\n');

      const m = await collectMetrics(root);
      expect(m.filesAnalysed).toBe(4); // a.ts, b.ts, big.ts, tool.py
      expect(m.jsTsFilesParsed).toBe(3);
      expect(m.files).toEqual(['src/a.ts', 'src/b.ts', 'src/big.ts']);
      expect(m.largeFiles).toEqual([{ file: 'src/big.ts', lines: 600 }]);
      expect(m.importLines['src/a.ts']['./b']).toBe(1);
      expect(m.skipped.minified_or_types).toBe(2);
      expect(m.skipped.excluded_dir).toBe(1);
      expect(m.truncated).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('skips files over the size limit and counts them', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'quality-metrics-'));
    try {
      await writeFile(path.join(root, 'huge.ts'), 'x'.repeat(LIMITS.maxFileBytes + 1));
      const m = await collectMetrics(root);
      expect(m.skipped.too_large).toBe(1);
      expect(m.filesAnalysed).toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
