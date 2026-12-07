import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MAX_ARCH_EDGES_PER_DIAGRAM, MAX_ARCH_NODES_PER_DIAGRAM } from '@audit/shared';
import { ArchitectureController } from './architecture.controller';
import { ArchitectureService } from './architecture.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '44444444-4444-4444-8444-444444444444';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const user = { orgId: ORG, userId: USER } as never;

interface Script {
  noAudit?: boolean;
  nodes?: unknown[];
  edges?: unknown[];
  metrics?: { metrics: unknown; truncated: boolean } | null;
}

function makeSvc(s: Script = {}) {
  const query = jest.fn(async (sql: string, _p?: unknown[]) => {
    if (sql.includes('FROM audits')) return s.noAudit ? { rows: [], rowCount: 0 } : { rows: [{}], rowCount: 1 };
    if (sql.includes('FROM architecture_nodes')) return { rows: s.nodes ?? [], rowCount: (s.nodes ?? []).length };
    if (sql.includes('FROM architecture_edges')) return { rows: s.edges ?? [], rowCount: (s.edges ?? []).length };
    if (sql.includes('FROM code_metrics')) return { rows: s.metrics ? [s.metrics] : [], rowCount: s.metrics ? 1 : 0 };
    return { rows: [], rowCount: 0 };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  return { svc: new ArchitectureService(db as never), db, query };
}

const nodeRow = (k: string, over: Record<string, unknown> = {}) => ({ node_key: k, label: k, kind: 'folder', file_count: '2', ...over });
const edgeRow = (a: string, b: string, over: Record<string, unknown> = {}) => ({
  from_key: a,
  to_key: b,
  kind: 'import',
  evidence: 'confirmed',
  file_path: 'a.ts',
  line: 3,
  note: null,
  ...over,
});

describe('ArchitectureService.graph', () => {
  it('reads inside withTenant with the user org and bound parameters only', async () => {
    const m = makeSvc({ nodes: [nodeRow('a'), nodeRow('b')], edges: [edgeRow('a', 'b')] });
    const g = await m.svc.graph(user, AUDIT, 'modules');
    expect(m.db.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: USER }, expect.any(Function));
    expect(g).toEqual({
      auditId: AUDIT,
      diagram: 'modules',
      nodes: [
        { id: 'a', label: 'a', kind: 'folder', fileCount: 2 },
        { id: 'b', label: 'b', kind: 'folder', fileCount: 2 },
      ],
      edges: [{ from: 'a', to: 'b', kind: 'import', evidence: 'confirmed', file: 'a.ts', line: 3, note: null }],
      truncated: false,
    });
    const sqls = m.query.mock.calls.filter((c) => (c[0] as string).includes('architecture_'));
    for (const c of sqls) {
      expect(c[1]).toEqual(expect.arrayContaining([AUDIT, ORG, 'modules']));
      expect(c[0]).not.toContain('modules'); // the diagram value is a parameter, not SQL text
    }
  });

  it('404 for a foreign or missing audit and reads no graph rows', async () => {
    const m = makeSvc({ noAudit: true });
    await expect(m.svc.graph(user, AUDIT, 'folders')).rejects.toBeInstanceOf(NotFoundException);
    expect(m.query.mock.calls.some((c) => (c[0] as string).includes('architecture_nodes'))).toBe(false);
  });

  it('an audit with no stored graph returns empty arrays (not an error, not a pass)', async () => {
    const g = await makeSvc().svc.graph(user, AUDIT, 'system');
    expect(g.nodes).toEqual([]);
    expect(g.edges).toEqual([]);
    expect(g.truncated).toBe(false);
  });

  it('flags truncation, drops the extra row and drops edges to cut-off nodes', async () => {
    const nodes = Array.from({ length: MAX_ARCH_NODES_PER_DIAGRAM + 1 }, (_, i) => nodeRow(`n${i}`));
    const g = await makeSvc({ nodes, edges: [edgeRow('n0', 'n1'), edgeRow('n0', `n${MAX_ARCH_NODES_PER_DIAGRAM}`)] }).svc.graph(user, AUDIT, 'folders');
    expect(g.nodes).toHaveLength(MAX_ARCH_NODES_PER_DIAGRAM);
    expect(g.edges).toHaveLength(1);
    expect(g.truncated).toBe(true);
  });

  it('flags truncation when the edge cap is exceeded', async () => {
    const edges = Array.from({ length: MAX_ARCH_EDGES_PER_DIAGRAM + 1 }, (_, i) => edgeRow('a', 'b', { line: i + 1 }));
    const g = await makeSvc({ nodes: [nodeRow('a'), nodeRow('b')], edges }).svc.graph(user, AUDIT, 'folders');
    expect(g.edges).toHaveLength(MAX_ARCH_EDGES_PER_DIAGRAM);
    expect(g.truncated).toBe(true);
  });

  it('never promotes an inferred edge: inferred kind or unknown evidence is returned as inferred', async () => {
    const g = await makeSvc({
      nodes: [nodeRow('a'), nodeRow('b')],
      edges: [edgeRow('a', 'b', { kind: 'inferred', evidence: 'confirmed' }), edgeRow('b', 'a', { evidence: 'weird' })],
    }).svc.graph(user, AUDIT, 'folders');
    expect(g.edges.every((e) => e.evidence === 'inferred')).toBe(true);
  });
});

describe('ArchitectureService.quality', () => {
  it('maps stored metrics and drops malformed entries', async () => {
    const stored = {
      filesAnalysed: 7,
      largeFiles: [{ file: 'a.ts', lines: 900 }, { file: 5, lines: 1 }, null],
      complexFunctions: [{ file: 'a.ts', name: 'f', complexity: 22 }, { file: 'a.ts', name: 'g' }],
      circularDependencies: [['a.ts', 'b.ts'], ['solo.ts'], 'nope'],
      orphanModules: ['c.ts', 9],
      duplicateBlocks: [{ evil: true }],
    };
    const q = await makeSvc({ metrics: { metrics: stored, truncated: true } }).svc.quality(user, AUDIT);
    expect(q).toEqual({
      auditId: AUDIT,
      metrics: {
        filesAnalysed: 7,
        largeFiles: [{ file: 'a.ts', lines: 900 }],
        complexFunctions: [{ file: 'a.ts', name: 'f', complexity: 22 }],
        circularDependencies: [['a.ts', 'b.ts']],
        orphanModules: ['c.ts'],
      },
      truncated: true,
    });
    expect(q!.metrics).not.toHaveProperty('duplicateBlocks');
  });

  it('returns null when nothing is stored and 404 for a foreign audit', async () => {
    await expect(makeSvc({ metrics: null }).svc.quality(user, AUDIT)).resolves.toBeNull();
    await expect(makeSvc({ noAudit: true }).svc.quality(user, AUDIT)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('survives a non-object metrics value', async () => {
    const q = await makeSvc({ metrics: { metrics: 'garbage', truncated: false } }).svc.quality(user, AUDIT);
    expect(q!.metrics.filesAnalysed).toBe(0);
    expect(q!.metrics.largeFiles).toEqual([]);
  });
});

describe('ArchitectureController', () => {
  const svc = (over: Record<string, unknown> = {}) => ({
    graph: jest.fn(async () => ({ ok: 1 })),
    quality: jest.fn(async () => null),
    ...over,
  });

  it('defaults the diagram to folders and rejects unknown values with 400', async () => {
    const s = svc();
    const ctl = new ArchitectureController(s as never);
    await ctl.architecture(user, AUDIT, undefined);
    expect(s.graph).toHaveBeenCalledWith(user, AUDIT, 'folders');
    await ctl.architecture(user, AUDIT, 'system');
    expect(s.graph).toHaveBeenLastCalledWith(user, AUDIT, 'system');
    expect(() => ctl.architecture(user, AUDIT, 'x; DROP TABLE')).toThrow(BadRequestException);
  });

  it('quality answers 404 with code no_quality_data when no metrics exist', async () => {
    const ctl = new ArchitectureController(svc() as never);
    const err = await ctl.quality(user, AUDIT).catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.getResponse()).toMatchObject({ code: 'no_quality_data' });
  });

  it('is protected by the session guard', () => {
    const guards = Reflect.getMetadata('__guards__', ArchitectureController) as { name: string }[];
    expect(guards.map((g) => g.name)).toEqual(['SessionGuard']);
  });
});
