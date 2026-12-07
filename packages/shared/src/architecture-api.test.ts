// Written, not yet run.
import { describe, expect, it } from 'vitest';
import {
  ArchitectureIngestRequestSchema,
  QualityIngestRequestSchema,
  buildMermaid,
  sanitizeMermaidLabel,
  type ArchitectureEdgeDto,
  type ArchitectureGraphDto,
  type ArchitectureNodeDto,
} from './architecture-api.js';

const node = (id: string, label: string, fileCount = 1): ArchitectureNodeDto => ({ id, label, kind: 'folder', fileCount });
const edge = (from: string, to: string, over: Partial<ArchitectureEdgeDto> = {}): ArchitectureEdgeDto => ({
  from,
  to,
  kind: 'import',
  evidence: 'confirmed',
  file: 'src/a.ts',
  line: 3,
  note: null,
  ...over,
});
const graph = (nodes: ArchitectureNodeDto[], edges: ArchitectureEdgeDto[], truncated = false): ArchitectureGraphDto => ({
  auditId: '00000000-0000-4000-8000-000000000001',
  diagram: 'folders',
  nodes,
  edges,
  truncated,
});

// Every line of the output must be one of these shapes. If hostile text could inject syntax, some line
// would fail to match (an extra statement, a click directive, a second arrow, ...).
const ALLOWED_LINES: RegExp[] = [
  /^flowchart LR$/,
  /^ {2}n\d+\["[\p{L}\p{N} ._/@-]*"\]$/u,
  /^ {2}class n\d+ k[A-Za-z]+$/,
  /^ {2}ntrunc\["[A-Za-z0-9 :]+"\]$/,
  /^ {2}class ntrunc kTruncated$/,
  /^ {2}n\d+ (-->|-\.->)\|(import|route|db|external|inferred)\| n\d+$/,
  /^ {2}%% truncated: omittedNodes=\d+ droppedEdges=\d+ scanLimit=(true|false)$/,
  /^ {2}classDef k[A-Za-z]+ [#:A-Za-z0-9,\- ]+$/,
];
function assertOnlyAllowedLines(text: string): void {
  for (const line of text.split('\n')) {
    expect(ALLOWED_LINES.some((r) => r.test(line)), `unexpected line: ${JSON.stringify(line)}`).toBe(true);
  }
}

describe('sanitizeMermaidLabel', () => {
  it('strips quotes, brackets, control characters and arrows', () => {
    const out = sanitizeMermaidLabel('"]; click x href "http://evil" --> y\n[z]');
    expect(out).not.toMatch(/["\[\];<>#|`(){}\\\n]/);
    expect(out).not.toContain('-->');
  });
  it('folds full-width look-alikes through NFKC before stripping', () => {
    const out = sanitizeMermaidLabel('＂］；');
    expect(out).toBe('unnamed');
  });
  it('keeps unicode letters, truncates and never returns empty', () => {
    expect(sanitizeMermaidLabel('src/über/模块')).toBe('src/über/模块');
    expect(sanitizeMermaidLabel('a'.repeat(500)).length).toBeLessThanOrEqual(63);
    expect(sanitizeMermaidLabel('"""')).toBe('unnamed');
  });
});

describe('buildMermaid hostile labels', () => {
  const hostile = [
    '"]; click x href "javascript:alert(1)"',
    'a\nb --> c\n  n99["x"]',
    'x --> y',
    '‮\u0000  weird 模块 😀',
    '%% comment\nclassDef x fill:red',
    '<img src=x onerror=alert(1)>',
    '```',
  ];
  const g = graph(hostile.map((h, i) => node(`id-${i}`, h)), [edge('id-0', 'id-1'), edge('id-1', 'id-2', { evidence: 'inferred' })]);

  it('does not alter graph structure', () => {
    const text = buildMermaid(g);
    assertOnlyAllowedLines(text);
    const nodeLines = text.split('\n').filter((l) => /^ {2}n\d+\[/.test(l));
    expect(nodeLines).toHaveLength(hostile.length);
    expect(text.split('\n').filter((l) => l.includes('-->') || l.includes('-.->'))).toHaveLength(2);
    // Words like "click" may remain as inert text inside the quoted label, but never the characters that make them syntax.
    expect(text).not.toContain('javascript:');
    expect(text).not.toContain('<img');
    expect(text).not.toContain('‮');
  });

  it('never uses repo text as a node id', () => {
    const text = buildMermaid(graph([node('click', 'click'), node('end', 'end')], [edge('click', 'end')]));
    expect(text).toContain('n1["click"]');
    expect(text).toContain('n1 -->|import| n2');
  });
});

describe('buildMermaid behaviour', () => {
  const base = graph(
    [node('a', 'a', 5), node('b', 'b', 3), node('c', 'c', 1)],
    [edge('a', 'b'), edge('b', 'c', { evidence: 'inferred', kind: 'inferred', file: null, line: null }), edge('a', 'c', { kind: 'route' })],
  );

  it('draws confirmed edges solid and inferred edges dashed', () => {
    const text = buildMermaid(base);
    expect(text).toContain('n1 -->|import| n2');
    expect(text).toContain('n2 -.->|inferred| n3');
    expect(text).toContain('n1 -->|route| n3');
  });

  it('evidenceOnly drops dashed edges', () => {
    const text = buildMermaid(base, { evidenceOnly: true });
    expect(text).not.toContain('-.->');
    expect(text).toContain('-->|import|');
    // an edge whose evidence says confirmed but whose kind is 'inferred' is still treated as inferred
    const odd = graph([node('a', 'a'), node('b', 'b')], [edge('a', 'b', { kind: 'inferred' })]);
    expect(buildMermaid(odd, { evidenceOnly: true })).not.toMatch(/-->|-\.->/);
  });

  it('is deterministic and independent of input order', () => {
    const shuffled = graph([...base.nodes].reverse(), [...base.edges].reverse());
    expect(buildMermaid(shuffled)).toBe(buildMermaid(base));
    expect(buildMermaid(base)).toBe(buildMermaid(base));
  });

  it('caps nodes, keeps the biggest ones, drops dangling edges and marks truncation', () => {
    const text = buildMermaid(base, { maxNodes: 2 });
    expect(text).toContain('1 more nodes not shown');
    expect(text).toContain('omittedNodes=1 droppedEdges=');
    expect(text.split('\n').filter((l) => /^ {2}n\d+\[/.test(l))).toHaveLength(2);
    expect(text).not.toContain('"c"');
    assertOnlyAllowedLines(text);
  });

  it('marks a scan-limit truncation even when all nodes are drawn', () => {
    const text = buildMermaid({ ...base, truncated: true });
    expect(text).toContain('scan limit reached');
    expect(text).toContain('scanLimit=true');
  });

  it('ignores edges that point at unknown nodes', () => {
    const text = buildMermaid(graph([node('a', 'a')], [edge('a', 'ghost')]));
    expect(text).not.toMatch(/-->|-\.->/);
  });

  it('handles an empty graph', () => {
    expect(buildMermaid(graph([], []))).toMatch(/^flowchart LR/);
  });

  it('uses only light pastel fills', () => {
    const fills = [...buildMermaid(base).matchAll(/fill:#([0-9a-f]{6})/g)].map((m) => m[1] as string);
    expect(fills.length).toBeGreaterThan(0);
    for (const f of fills) {
      const lum = [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)).reduce((a, b) => a + b, 0) / 3;
      expect(lum).toBeGreaterThan(220);
    }
  });
});

describe('ArchitectureIngestRequestSchema', () => {
  const diagram = (over: Record<string, unknown> = {}) => ({
    diagram: 'folders',
    nodes: [
      { id: 'src', label: 'src', kind: 'folder', fileCount: 2 },
      { id: 'lib', label: 'lib', kind: 'folder', fileCount: 1 },
    ],
    edges: [{ from: 'src', to: 'lib', kind: 'import', evidence: 'confirmed', file: 'src/a.ts', line: 1, note: null }],
    truncated: false,
    ...over,
  });
  const req = (over: Record<string, unknown> = {}) => ({
    moduleId: '10',
    scanner: 'dependency-cruiser',
    scannerVersion: '0.0.0-test',
    diagrams: [diagram()],
    ...over,
  });

  it('accepts a valid request', () => {
    expect(ArchitectureIngestRequestSchema.safeParse(req()).success).toBe(true);
  });
  it('rejects wrong module, unknown keys and duplicate diagrams', () => {
    expect(ArchitectureIngestRequestSchema.safeParse(req({ moduleId: '09' })).success).toBe(false);
    expect(ArchitectureIngestRequestSchema.safeParse(req({ extra: 1 })).success).toBe(false);
    expect(ArchitectureIngestRequestSchema.safeParse(req({ diagrams: [diagram(), diagram()] })).success).toBe(false);
  });
  it('rejects confirmed edges without file:line and edges to unknown nodes', () => {
    const noProof = diagram({
      edges: [{ from: 'src', to: 'lib', kind: 'import', evidence: 'confirmed', file: null, line: null, note: null }],
    });
    expect(ArchitectureIngestRequestSchema.safeParse(req({ diagrams: [noProof] })).success).toBe(false);
    const dangling = diagram({
      edges: [{ from: 'src', to: 'nope', kind: 'inferred', evidence: 'inferred', file: null, line: null, note: null }],
    });
    expect(ArchitectureIngestRequestSchema.safeParse(req({ diagrams: [dangling] })).success).toBe(false);
  });
  it('rejects duplicate node ids, unsafe paths and over-cap node counts', () => {
    const dup = diagram({ nodes: [diagram().nodes[0], diagram().nodes[0]], edges: [] });
    expect(ArchitectureIngestRequestSchema.safeParse(req({ diagrams: [dup] })).success).toBe(false);
    const bad = diagram({
      edges: [{ from: 'src', to: 'lib', kind: 'import', evidence: 'confirmed', file: '../etc/passwd', line: 1, note: null }],
    });
    expect(ArchitectureIngestRequestSchema.safeParse(req({ diagrams: [bad] })).success).toBe(false);
    const many = diagram({
      nodes: Array.from({ length: 2001 }, (_, i) => ({ id: `n${i}`, label: 'x', kind: 'folder', fileCount: 1 })),
      edges: [],
    });
    expect(ArchitectureIngestRequestSchema.safeParse(req({ diagrams: [many] })).success).toBe(false);
  });
});

describe('QualityIngestRequestSchema', () => {
  const req = (over: Record<string, unknown> = {}) => ({
    moduleId: '09',
    scanner: 'quality-scan',
    scannerVersion: '0.0.0-test',
    metrics: {
      filesAnalysed: 10,
      largeFiles: [{ file: 'src/big.ts', lines: 1200 }],
      complexFunctions: [{ file: 'src/a.ts', name: 'handle', complexity: 31 }],
      circularDependencies: [['src/a.ts', 'src/b.ts']],
      orphanModules: ['src/unused.ts'],
    },
    truncated: false,
    ...over,
  });
  it('accepts a valid request', () => {
    expect(QualityIngestRequestSchema.safeParse(req()).success).toBe(true);
  });
  it('rejects duplicateBlocks, absolute paths and one-file cycles', () => {
    const m = req().metrics;
    expect(QualityIngestRequestSchema.safeParse(req({ metrics: { ...m, duplicateBlocks: [] } })).success).toBe(false);
    expect(
      QualityIngestRequestSchema.safeParse(req({ metrics: { ...m, orphanModules: ['/etc/passwd'] } })).success,
    ).toBe(false);
    expect(
      QualityIngestRequestSchema.safeParse(req({ metrics: { ...m, circularDependencies: [['src/a.ts']] } })).success,
    ).toBe(false);
  });
});
