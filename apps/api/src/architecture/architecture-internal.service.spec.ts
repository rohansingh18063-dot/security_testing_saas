import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { ArchitectureInternalService } from './architecture-internal.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';

// Obviously fake repo-derived text, used to prove nothing is logged.
const FAKE_LABEL = 'fake-label-marker';
const FAKE_FILE = 'src/fake-dir-marker/a.ts';

const node = (id: string, over: Record<string, unknown> = {}) => ({ id, label: FAKE_LABEL, kind: 'folder', fileCount: 3, ...over });
const edge = (from: string, to: string, over: Record<string, unknown> = {}) => ({
  from,
  to,
  kind: 'import',
  evidence: 'confirmed',
  file: FAKE_FILE,
  line: 4,
  note: null,
  ...over,
});
const diagram = (over: Record<string, unknown> = {}) => ({
  diagram: 'folders',
  nodes: [node('a'), node('b')],
  edges: [edge('a', 'b')],
  truncated: false,
  ...over,
});
const archBody = (diagrams: unknown[] = [diagram()]) => ({ moduleId: '10', scanner: 'dependency-cruiser', scannerVersion: '0.0.0-test', diagrams });
const metrics = (over: Record<string, unknown> = {}) => ({
  filesAnalysed: 10,
  largeFiles: [{ file: FAKE_FILE, lines: 2000 }],
  complexFunctions: [{ file: FAKE_FILE, name: 'fakeFn', complexity: 31 }],
  circularDependencies: [['a.ts', 'b.ts']],
  orphanModules: ['c.ts'],
  ...over,
});
const qualityBody = (over: Record<string, unknown> = {}) => ({
  moduleId: '09',
  scanner: 'madge',
  scannerVersion: '0.0.0-test',
  metrics: metrics(),
  truncated: false,
  ...over,
});

interface Script {
  moduleStatus?: string | null; // null = no audit_modules row
  noAudit?: boolean;
  rowCount?: number;
  dbError?: { code: string; message: string };
}

function makeSvc(s: Script = {}) {
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.includes('FROM audits')) return s.noAudit ? { rows: [], rowCount: 0 } : { rows: [{}], rowCount: 1 };
    if (sql.includes('FROM audit_modules')) {
      return s.moduleStatus === null
        ? { rows: [], rowCount: 0 }
        : { rows: [{ status: s.moduleStatus ?? 'running' }], rowCount: 1 };
    }
    if (s.dbError && sql.includes('INSERT INTO')) {
      throw Object.assign(new Error(s.dbError.message), { code: s.dbError.code });
    }
    return { rows: [], rowCount: s.rowCount ?? 1 };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const svc = new ArchitectureInternalService(db as never);
  const calls = (needle: string) =>
    (query.mock.calls as unknown as Array<[string, unknown[]]>).filter((c) => c[0].includes(needle));
  return { svc, db, query, calls };
}

describe('ArchitectureInternalService', () => {
  let logSpies: jest.SpyInstance[];
  beforeEach(() => {
    logSpies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
  });
  afterEach(() => jest.restoreAllMocks());

  describe('ingestArchitecture', () => {
    it('inserts nodes and edges with bound parameters and ON CONFLICT DO NOTHING', async () => {
      const m = makeSvc({ rowCount: 2 });
      await expect(m.svc.ingestArchitecture(ORG, AUDIT, archBody())).resolves.toEqual({ nodesInserted: 2, edgesInserted: 2 });
      const nodes = m.calls('INSERT INTO architecture_nodes');
      const edges = m.calls('INSERT INTO architecture_edges');
      expect(nodes).toHaveLength(1);
      expect(edges).toHaveLength(1);
      for (const c of [...nodes, ...edges]) {
        expect(c[0]).toContain('ON CONFLICT DO NOTHING');
        // Repo text must be a parameter, never part of the SQL text.
        expect(c[0]).not.toContain(FAKE_LABEL);
        expect(c[0]).not.toContain(FAKE_FILE);
        expect(c[1]).toEqual(expect.arrayContaining([ORG, AUDIT]));
      }
      expect(nodes[0]![1]).toContain(FAKE_LABEL);
      expect(edges[0]![1]).toContain(FAKE_FILE);
    });

    it('writes in chunks of at most 500 rows', async () => {
      const ids = Array.from({ length: 1201 }, (_, i) => `n${i}`);
      const m = makeSvc();
      await m.svc.ingestArchitecture(ORG, AUDIT, archBody([diagram({ nodes: ids.map((i) => node(i)), edges: [] })]));
      const calls = m.calls('INSERT INTO architecture_nodes');
      expect(calls).toHaveLength(3); // 500 + 500 + 201
      expect(calls[0]![1]).toHaveLength(500 * 7);
      expect(calls[2]![1]).toHaveLength(201 * 7);
    });

    it('accepts several diagrams in one post and a re-post that inserts nothing', async () => {
      const m = makeSvc({ rowCount: 0 });
      const body = archBody([diagram(), diagram({ diagram: 'modules' })]);
      await expect(m.svc.ingestArchitecture(ORG, AUDIT, body)).resolves.toEqual({ nodesInserted: 0, edgesInserted: 0 });
      expect(m.calls('INSERT INTO architecture_nodes')).toHaveLength(2);
    });

    it('rejects a module that is not running with 409 and writes nothing', async () => {
      for (const status of ['pending', 'completed', 'failed', 'timed_out']) {
        const m = makeSvc({ moduleStatus: status });
        await expect(m.svc.ingestArchitecture(ORG, AUDIT, archBody())).rejects.toBeInstanceOf(ConflictException);
        expect(m.calls('INSERT INTO')).toHaveLength(0);
      }
    });

    it('locks module 10 only', async () => {
      const m = makeSvc();
      await m.svc.ingestArchitecture(ORG, AUDIT, archBody());
      expect(m.calls('FROM audit_modules')[0]![1]).toEqual([AUDIT, '10', ORG]);
    });

    it('409 when the module row is missing, 404 when the audit is not visible', async () => {
      await expect(makeSvc({ moduleStatus: null }).svc.ingestArchitecture(ORG, AUDIT, archBody())).rejects.toBeInstanceOf(ConflictException);
      await expect(makeSvc({ noAudit: true }).svc.ingestArchitecture(ORG, AUDIT, archBody())).rejects.toBeInstanceOf(NotFoundException);
    });

    it('400 for a wrong module id, an unknown field, a dangling edge and an unconfirmable confirmed edge', async () => {
      const bad: unknown[] = [
        { ...archBody(), moduleId: '09' },
        { ...archBody(), extra: 1 },
        archBody([diagram({ edges: [edge('a', 'missing')] })]),
        archBody([diagram({ edges: [edge('a', 'b', { file: null, line: null })] })]),
        archBody([diagram(), diagram()]), // same diagram twice
        undefined,
      ];
      for (const b of bad) {
        const m = makeSvc();
        await expect(m.svc.ingestArchitecture(ORG, AUDIT, b)).rejects.toBeInstanceOf(BadRequestException);
        expect(m.db.withTenant).not.toHaveBeenCalled();
      }
    });

    it('rejects an inferred-kind edge that claims confirmed evidence (DB CHECK would fail otherwise)', async () => {
      const m = makeSvc();
      const b = archBody([diagram({ edges: [edge('a', 'b', { kind: 'inferred', evidence: 'confirmed' })] })]);
      await expect(m.svc.ingestArchitecture(ORG, AUDIT, b)).rejects.toBeInstanceOf(BadRequestException);
      expect(m.db.withTenant).not.toHaveBeenCalled();
    });

    it('rejects keys over 500 chars and paths over 1000 chars (tighter than the zod schema)', async () => {
      const longKey = 'k'.repeat(501);
      const longPath = 'p/'.repeat(501); // 1002 chars, valid for zod (<= 1024)
      const cases = [
        archBody([diagram({ nodes: [node(longKey)], edges: [] })]),
        archBody([diagram({ edges: [edge('a', 'b', { file: longPath })] })]),
      ];
      for (const b of cases) {
        const m = makeSvc();
        await expect(m.svc.ingestArchitecture(ORG, AUDIT, b)).rejects.toBeInstanceOf(BadRequestException);
      }
    });

    it('400 for traversal and absolute paths (shared schema)', async () => {
      for (const file of ['../etc/passwd', '/etc/passwd', 'a\\b', 'C:/x']) {
        const m = makeSvc();
        await expect(m.svc.ingestArchitecture(ORG, AUDIT, archBody([diagram({ edges: [edge('a', 'b', { file })] })]))).rejects.toBeInstanceOf(
          BadRequestException,
        );
      }
    });

    it('turns a raw Postgres error into a generic 500 without the row text', async () => {
      const m = makeSvc({ dbError: { code: '23514', message: `check violated for ${FAKE_LABEL}` } });
      const err = await m.svc.ingestArchitecture(ORG, AUDIT, archBody()).catch((e) => e);
      expect(err.getStatus()).toBe(500);
      expect(JSON.stringify(err.getResponse())).not.toContain(FAKE_LABEL);
    });

    it('never logs graph content, even in the validation-failure message', async () => {
      const m = makeSvc();
      await m.svc.ingestArchitecture(ORG, AUDIT, archBody());
      const bad = await m.svc.ingestArchitecture(ORG, AUDIT, archBody([diagram({ edges: [edge('a', 'zzz-secret-marker')] })])).catch((e) => e);
      expect(JSON.stringify(bad.getResponse())).not.toContain('zzz-secret-marker');
      const logged = JSON.stringify(logSpies.flatMap((s) => s.mock.calls));
      expect(logged).not.toContain(FAKE_LABEL);
      expect(logged).not.toContain(FAKE_FILE);
      expect(logged).toContain(AUDIT);
    });
  });

  describe('ingestQuality', () => {
    it('stores one metrics row with bound parameters and reports stored=true', async () => {
      const m = makeSvc({ rowCount: 1 });
      await expect(m.svc.ingestQuality(ORG, AUDIT, qualityBody())).resolves.toEqual({ stored: true });
      const ins = m.calls('INSERT INTO code_metrics');
      expect(ins).toHaveLength(1);
      expect(ins[0]![0]).toContain('ON CONFLICT DO NOTHING');
      expect(ins[0]![0]).not.toContain(FAKE_FILE);
      expect(JSON.parse(ins[0]![1]![2] as string)).toEqual(metrics());
      expect(m.calls('FROM audit_modules')[0]![1]).toEqual([AUDIT, '09', ORG]);
    });

    it('a re-post is a no-op (stored=false)', async () => {
      await expect(makeSvc({ rowCount: 0 }).svc.ingestQuality(ORG, AUDIT, qualityBody())).resolves.toEqual({ stored: false });
    });

    it('409 unless module 09 is running', async () => {
      const m = makeSvc({ moduleStatus: 'completed' });
      await expect(m.svc.ingestQuality(ORG, AUDIT, qualityBody())).rejects.toBeInstanceOf(ConflictException);
      expect(m.calls('INSERT INTO')).toHaveLength(0);
    });

    it('400 for wrong module id, duplicateBlocks, unknown fields, traversal paths and one-element cycles', async () => {
      const bad: unknown[] = [
        qualityBody({ moduleId: '10' }),
        qualityBody({ metrics: metrics({ duplicateBlocks: [] }) }),
        qualityBody({ metrics: metrics({ largeFiles: [{ file: '../x', lines: 5 }] }) }),
        qualityBody({ metrics: metrics({ circularDependencies: [['only-one.ts']] }) }),
        qualityBody({ metrics: metrics({ complexFunctions: [{ file: 'a.ts', name: 'f', complexity: 0 }] }) }),
        qualityBody({ extra: true }),
      ];
      for (const b of bad) {
        const m = makeSvc();
        await expect(m.svc.ingestQuality(ORG, AUDIT, b)).rejects.toBeInstanceOf(BadRequestException);
        expect(m.db.withTenant).not.toHaveBeenCalled();
      }
    });

    it('400 for paths over 1000 chars and never logs metrics content', async () => {
      const m = makeSvc();
      const longPath = 'p/'.repeat(501);
      await expect(
        m.svc.ingestQuality(ORG, AUDIT, qualityBody({ metrics: metrics({ orphanModules: [longPath] }) })),
      ).rejects.toBeInstanceOf(BadRequestException);
      await makeSvc().svc.ingestQuality(ORG, AUDIT, qualityBody());
      const logged = JSON.stringify(logSpies.flatMap((s) => s.mock.calls));
      expect(logged).not.toContain(FAKE_FILE);
      expect(logged).not.toContain('fakeFn');
    });

    it('generic 500 on a Postgres error', async () => {
      const m = makeSvc({ dbError: { code: '23514', message: `bad ${FAKE_FILE}` } });
      const err = await m.svc.ingestQuality(ORG, AUDIT, qualityBody()).catch((e) => e);
      expect(err.getStatus()).toBe(500);
      expect(JSON.stringify(err.getResponse())).not.toContain(FAKE_FILE);
    });
  });
});
