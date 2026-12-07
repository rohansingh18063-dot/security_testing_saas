import { describe, expect, it } from 'vitest';
import {
  MAX_CYCLE_LENGTH,
  MAX_EDGES,
  MAX_NODES,
  cleanText,
  safeRelPath,
  sanitizeGraph,
  sanitizeMetrics,
} from './sanitize.js';
import type { DiagramParts, QualityParts } from './types.js';

describe('safeRelPath', () => {
  it('accepts relative paths and strips the container mount point', () => {
    expect(safeRelPath('src/a.ts')).toBe('src/a.ts');
    expect(safeRelPath('/scan/src/a.ts')).toBe('src/a.ts');
    expect(safeRelPath('./src\\a.ts')).toBe('src/a.ts');
  });
  it('rejects absolute, traversal, drive-letter and control-character paths', () => {
    for (const p of ['/etc/passwd', '../x', 'a/../b', 'C:/x', 'a\u0000b', 'a\nb', '', '/scan/../etc']) {
      expect(safeRelPath(p)).toBeNull();
    }
    expect(safeRelPath(42)).toBeNull();
    expect(safeRelPath('a'.repeat(1025))).toBeNull();
  });
});

describe('cleanText', () => {
  it('removes control characters and caps the length', () => {
    expect(cleanText('a\nb\u0000c', 10)).toBe('a b c');
    expect(cleanText('x'.repeat(50), 5)).toBe('xxxxx');
    expect(cleanText(undefined, 5)).toBe('');
  });
});

const node = (id: string, fileCount = 1, kind: 'folder' | 'module' | 'package' | 'external' = 'folder') => ({
  id,
  label: id,
  kind,
  fileCount,
});

describe('sanitizeGraph', () => {
  it('downgrades a confirmed edge without file:line to inferred', () => {
    const g: DiagramParts = {
      nodes: [node('a'), node('b')],
      edges: [{ from: 'a', to: 'b', kind: 'import', evidence: 'confirmed', file: null, line: null, note: null }],
      truncated: false,
    };
    expect(sanitizeGraph(g).edges[0]!.evidence).toBe('inferred');
  });

  it('keeps a confirmed edge that has file and line', () => {
    const g: DiagramParts = {
      nodes: [node('a'), node('b')],
      edges: [{ from: 'a', to: 'b', kind: 'import', evidence: 'confirmed', file: '/scan/src/a.ts', line: 3, note: null }],
      truncated: false,
    };
    expect(sanitizeGraph(g).edges[0]).toMatchObject({ evidence: 'confirmed', file: 'src/a.ts', line: 3 });
  });

  it('never keeps evidence confirmed on a kind inferred edge', () => {
    const g: DiagramParts = {
      nodes: [node('a'), node('b')],
      edges: [{ from: 'a', to: 'b', kind: 'inferred', evidence: 'confirmed', file: 'a.ts', line: 1, note: null }],
      truncated: false,
    };
    expect(sanitizeGraph(g).edges[0]!.evidence).toBe('inferred');
  });

  it('drops a confirmed edge path that escapes the workspace to inferred with no file', () => {
    const g: DiagramParts = {
      nodes: [node('a'), node('b')],
      edges: [{ from: 'a', to: 'b', kind: 'import', evidence: 'confirmed', file: '../../etc/passwd', line: 1, note: null }],
      truncated: false,
    };
    expect(sanitizeGraph(g).edges[0]).toMatchObject({ evidence: 'inferred', file: null });
  });

  it('drops dangling edges, duplicate nodes, unknown kinds and duplicate edges', () => {
    const g = {
      nodes: [node('a'), node('a'), node('b'), { id: 'c', label: 'c', kind: 'weird', fileCount: 1 }],
      edges: [
        { from: 'a', to: 'zzz', kind: 'import', evidence: 'inferred', file: null, line: null, note: null },
        { from: 'a', to: 'b', kind: 'import', evidence: 'inferred', file: null, line: null, note: null },
        { from: 'a', to: 'b', kind: 'import', evidence: 'inferred', file: null, line: null, note: null },
        { from: 'a', to: 'b', kind: 'bogus', evidence: 'inferred', file: null, line: null, note: null },
      ],
      truncated: false,
    } as unknown as DiagramParts;
    const out = sanitizeGraph(g);
    expect(out.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(out.edges).toHaveLength(1);
  });

  it('strips control characters from labels and notes', () => {
    const g: DiagramParts = {
      nodes: [{ id: 'a', label: 'x"]\nclassDef evil', kind: 'folder', fileCount: 1 }, node('b')],
      edges: [{ from: 'a', to: 'b', kind: 'import', evidence: 'inferred', file: null, line: null, note: 'n\u0007ote' }],
      truncated: false,
    };
    const out = sanitizeGraph(g);
    expect(out.nodes[0]!.label).not.toMatch(/[\n\u0007]/);
    expect(out.edges[0]!.note).toBe('n ote');
  });

  it('caps nodes (keeping the biggest) and edges (keeping confirmed first) and flags truncated', () => {
    const nodes = Array.from({ length: MAX_NODES + 5 }, (_, i) => node(`n${i}`, i));
    const big = sanitizeGraph({ nodes, edges: [], truncated: false });
    expect(big.nodes).toHaveLength(MAX_NODES);
    expect(big.truncated).toBe(true);
    expect(big.nodes.some((n) => n.id === `n${MAX_NODES + 4}`)).toBe(true);
    expect(big.nodes.some((n) => n.id === 'n0')).toBe(false);

    const edges = Array.from({ length: MAX_EDGES + 3 }, (_, i) => ({
      from: 'a',
      to: 'b',
      kind: 'import' as const,
      evidence: (i === MAX_EDGES + 2 ? 'confirmed' : 'inferred') as 'confirmed' | 'inferred',
      file: `f${i}.ts`,
      line: 1,
      note: null,
    }));
    const e = sanitizeGraph({ nodes: [node('a'), node('b')], edges, truncated: false });
    expect(e.edges).toHaveLength(MAX_EDGES);
    expect(e.truncated).toBe(true);
    expect(e.edges.some((x) => x.evidence === 'confirmed')).toBe(true);
  });

  it('keeps an incoming truncated flag', () => {
    expect(sanitizeGraph({ nodes: [], edges: [], truncated: true }).truncated).toBe(true);
  });
});

const parts = (m: Partial<QualityParts['metrics']>, truncated = false): QualityParts => ({
  truncated,
  metrics: { filesAnalysed: 3, largeFiles: [], complexFunctions: [], circularDependencies: [], orphanModules: [], ...m },
});

describe('sanitizeMetrics', () => {
  it('sorts lists, relativises paths and drops invalid ones', () => {
    const out = sanitizeMetrics(
      parts({
        largeFiles: [
          { file: 'b.ts', lines: 10 },
          { file: '/scan/a.ts', lines: 99 },
          { file: '../evil', lines: 1000 },
        ],
        complexFunctions: [
          { file: 'a.ts', name: 'f', complexity: 0 }, // below the API minimum
          { file: 'a.ts', name: 'g\nh', complexity: 30 },
        ],
        orphanModules: ['z.ts', 'a.ts', 'a.ts', '/etc/x'],
      }),
    );
    expect(out.metrics.largeFiles).toEqual([
      { file: 'a.ts', lines: 99 },
      { file: 'b.ts', lines: 10 },
    ]);
    expect(out.metrics.complexFunctions).toEqual([{ file: 'a.ts', name: 'g h', complexity: 30 }]);
    expect(out.metrics.orphanModules).toEqual(['a.ts', 'z.ts']);
    expect(out.truncated).toBe(false);
  });

  it('drops a cycle with an unusable member instead of shortening it', () => {
    const out = sanitizeMetrics(parts({ circularDependencies: [['a.ts', '../x'], ['a.ts', 'b.ts'], ['only.ts']] }));
    expect(out.metrics.circularDependencies).toEqual([['a.ts', 'b.ts']]);
  });

  it('drops an over-long cycle and says truncated', () => {
    const long = Array.from({ length: MAX_CYCLE_LENGTH + 1 }, (_, i) => `f${i}.ts`);
    const out = sanitizeMetrics(parts({ circularDependencies: [long] }));
    expect(out.metrics.circularDependencies).toEqual([]);
    expect(out.truncated).toBe(true);
  });

  it('caps the lists and flags truncated', () => {
    const largeFiles = Array.from({ length: 501 }, (_, i) => ({ file: `f${i}.ts`, lines: i }));
    const out = sanitizeMetrics(parts({ largeFiles }));
    expect(out.metrics.largeFiles).toHaveLength(500);
    expect(out.truncated).toBe(true);
  });
});
