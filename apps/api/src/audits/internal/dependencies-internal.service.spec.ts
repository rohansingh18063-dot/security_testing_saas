import { BadRequestException, ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { auditArtifactKey } from '../../storage/artifact-keys';
import { DependenciesInternalController } from './dependencies-internal.controller';
import { DependenciesInternalService } from './dependencies-internal.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const OTHER_AUDIT = '33333333-3333-4333-8333-333333333333';
const SHA = 'a'.repeat(64);
const KEY = `tenants/${ORG}/audits/${AUDIT}/sbom.cdx.json`;

// Obviously fake package data, used to prove nothing is logged.
const FAKE_NAME = 'fake-package-name-marker';
const FAKE_FILE = 'apps/fake-dir-marker/package-lock.json';

const pkg = (over: Record<string, unknown> = {}) => ({
  ecosystem: 'npm',
  name: FAKE_NAME,
  version: '1.2.3',
  relationship: 'direct',
  licenses: ['MIT'],
  file: FAKE_FILE,
  ...over,
});
const body = (packages: unknown[] = [pkg()]) => ({
  moduleId: '05',
  scanner: 'trivy',
  scannerVersion: '0.0.0-test',
  db: { updatedAt: '2026-01-01T00:00:00.000Z', downloadedAt: '2026-01-02T00:00:00.000Z', version: 2 },
  ecosystems: [{ name: 'npm', manifests: ['package.json'], lockfiles: ['package-lock.json'], assessed: true, packageCount: packages.length }],
  packages,
});
const artifact = (over: Record<string, unknown> = {}) => ({
  kind: 'sbom_cyclonedx',
  sizeBytes: 1234,
  sha256: SHA,
  objectKey: KEY,
  ...over,
});

interface Script {
  moduleStatus?: string | null; // null = no audit_modules row
  pkgRowCount?: number;
  dbError?: { code: string; message: string };
}

function makeSvc(s: Script = {}) {
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.includes('FROM audits')) return { rows: [{}], rowCount: 1 };
    if (sql.includes('FROM audit_modules')) {
      return s.moduleStatus === null
        ? { rows: [], rowCount: 0 }
        : { rows: [{ status: s.moduleStatus ?? 'running' }], rowCount: 1 };
    }
    if (s.dbError && sql.includes('INSERT INTO')) {
      throw Object.assign(new Error(s.dbError.message), { code: s.dbError.code });
    }
    if (sql.includes('INSERT INTO audit_dependencies ')) return { rows: [], rowCount: s.pkgRowCount ?? 1 };
    return { rows: [], rowCount: 1 };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const svc = new DependenciesInternalService(db as never);
  const calls = (needle: string) => query.mock.calls.filter((c) => (c[0] as string).includes(needle));
  return { svc, db, query, calls };
}

describe('DependenciesInternalService.ingestDependencies', () => {
  let logSpies: jest.SpyInstance[];
  beforeEach(() => {
    logSpies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
  });
  afterEach(() => jest.restoreAllMocks());

  it('stores the scan context once and the packages with bound parameters', async () => {
    const m = makeSvc({ pkgRowCount: 1 });
    await expect(m.svc.ingestDependencies(ORG, AUDIT, body())).resolves.toEqual({ inserted: 1 });
    const scan = m.calls('INSERT INTO audit_dependency_scans');
    expect(scan).toHaveLength(1);
    expect(scan[0]![0]).toContain('ON CONFLICT (audit_id) DO NOTHING');
    const [sql, params] = m.calls('INSERT INTO audit_dependencies ')[0] as [string, unknown[]];
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(sql).not.toContain(FAKE_NAME);
    expect(params).toContain(FAKE_NAME);
  });

  it('idempotent re-post: everything conflicts, 0 inserted', async () => {
    const m = makeSvc({ pkgRowCount: 0 });
    await expect(m.svc.ingestDependencies(ORG, AUDIT, body())).resolves.toEqual({ inserted: 0 });
  });

  it('chunks 1001 packages into 3 statements and sums the counts', async () => {
    const many = Array.from({ length: 1001 }, (_, i) => pkg({ name: `p${i}` }));
    const m = makeSvc();
    m.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM audits')) return { rows: [{}], rowCount: 1 };
      if (sql.includes('FROM audit_modules')) return { rows: [{ status: 'running' }], rowCount: 1 };
      if (sql.includes('INSERT INTO audit_dependencies ')) return { rows: [], rowCount: (params?.length ?? 0) / 8 };
      return { rows: [], rowCount: 1 };
    });
    await expect(m.svc.ingestDependencies(ORG, AUDIT, body(many))).resolves.toEqual({ inserted: 1001 });
    expect(m.calls('INSERT INTO audit_dependencies ')).toHaveLength(3);
  });

  it.each(['pending', 'completed', 'error', 'cancelled'])('module %s => 409 and no insert', async (st) => {
    const m = makeSvc({ moduleStatus: st });
    await expect(m.svc.ingestDependencies(ORG, AUDIT, body())).rejects.toThrow(ConflictException);
    expect(m.calls('INSERT INTO')).toHaveLength(0);
  });

  it('missing module row => 409', async () => {
    const m = makeSvc({ moduleStatus: null });
    await expect(m.svc.ingestDependencies(ORG, AUDIT, body())).rejects.toThrow(ConflictException);
  });

  it('a path with ".." is rejected by the schema before the database is touched', async () => {
    const m = makeSvc();
    await expect(m.svc.ingestDependencies(ORG, AUDIT, body([pkg({ file: '../etc/passwd' })]))).rejects.toThrow(
      BadRequestException,
    );
    expect(m.db.withTenant).not.toHaveBeenCalled();
  });

  it('wrong moduleId is rejected', async () => {
    const m = makeSvc();
    await expect(m.svc.ingestDependencies(ORG, AUDIT, { ...body(), moduleId: '06' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('a raw database error becomes a generic 500 that does not echo the DB message', async () => {
    const m = makeSvc({ dbError: { code: '22001', message: `Failing row contains (${FAKE_NAME})` } });
    const err = await m.svc.ingestDependencies(ORG, AUDIT, body()).catch((e: unknown) => e);
    expect((err as { status?: number }).status).toBe(500);
    expect(JSON.stringify((err as { response?: unknown }).response)).not.toContain(FAKE_NAME);
  });

  it('never logs package data (names, paths, versions), on success or failure', async () => {
    await makeSvc().svc.ingestDependencies(ORG, AUDIT, body());
    await makeSvc({ dbError: { code: '22001', message: `row (${FAKE_NAME}, ${FAKE_FILE})` } })
      .svc.ingestDependencies(ORG, AUDIT, body())
      .catch(() => undefined);
    await makeSvc().svc.ingestDependencies(ORG, AUDIT, body([pkg({ file: '../x' })])).catch(() => undefined);
    const logged = logSpies.flatMap((s) => s.mock.calls).map((c) => JSON.stringify(c));
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) for (const f of [FAKE_NAME, FAKE_FILE, '1.2.3', 'MIT']) expect(line).not.toContain(f);
  });
});

describe('DependenciesInternalService.registerArtifact', () => {
  afterEach(() => jest.restoreAllMocks());

  it('registers with the server-built key and ON CONFLICT DO NOTHING', async () => {
    const m = makeSvc();
    await expect(m.svc.registerArtifact(ORG, AUDIT, artifact())).resolves.toEqual({ registered: true });
    const [sql, params] = m.calls('INSERT INTO audit_artifacts')[0] as [string, unknown[]];
    expect(sql).toContain('ON CONFLICT (audit_id, kind) DO NOTHING');
    expect(params).toContain(KEY);
  });

  it.each([
    `tenants/${ORG}/audits/${OTHER_AUDIT}/sbom.cdx.json`,
    `tenants/${OTHER_AUDIT}/audits/${AUDIT}/sbom.cdx.json`,
    `${KEY}/../other.json`,
    '../sbom.cdx.json',
    `${KEY} `,
  ])('object key %s => 400 bad_object_key, database untouched', async (objectKey) => {
    const m = makeSvc();
    const err = await m.svc.registerArtifact(ORG, AUDIT, artifact({ objectKey })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    // Either the schema or the key comparison rejects it; neither may reach the database.
    expect(m.db.withTenant).not.toHaveBeenCalled();
  });

  it('the exact key mismatch of a well-formed key answers code bad_object_key', async () => {
    const m = makeSvc();
    const err = await m.svc
      .registerArtifact(ORG, AUDIT, artifact({ objectKey: `tenants/${ORG}/audits/${OTHER_AUDIT}/sbom.cdx.json` }))
      .catch((e: unknown) => e);
    expect((err as BadRequestException).getResponse()).toMatchObject({ code: 'bad_object_key' });
  });

  it('rejects a bad sha256, wrong kind and oversize artifact', async () => {
    const m = makeSvc();
    for (const bad of [{ sha256: 'xyz' }, { kind: 'other' }, { sizeBytes: 52428801 }]) {
      await expect(m.svc.registerArtifact(ORG, AUDIT, artifact(bad))).rejects.toThrow(BadRequestException);
    }
  });

  it('module not running => 409', async () => {
    const m = makeSvc({ moduleStatus: 'completed' });
    await expect(m.svc.registerArtifact(ORG, AUDIT, artifact())).rejects.toThrow(ConflictException);
    expect(m.calls('INSERT INTO audit_artifacts')).toHaveLength(0);
  });
});

describe('auditArtifactKey', () => {
  it('builds the fixed key from UUIDs', () => {
    expect(auditArtifactKey(ORG, AUDIT, 'sbom.cdx.json')).toBe(KEY);
  });
  it('rejects non-UUID ids and unknown names', () => {
    expect(() => auditArtifactKey('../x', AUDIT, 'sbom.cdx.json')).toThrow();
    expect(() => auditArtifactKey(ORG, 'nope', 'sbom.cdx.json')).toThrow();
    expect(() => auditArtifactKey(ORG, AUDIT, '../evil' as never)).toThrow();
  });
});

describe('DependenciesInternalController token binding', () => {
  const makeCtl = () => {
    const svc = {
      ingestDependencies: jest.fn(async () => ({ inserted: 1 })),
      registerArtifact: jest.fn(async () => ({ registered: true as const })),
    };
    return { svc, ctl: new DependenciesInternalController(svc as never) };
  };
  const req = (auditId: string | undefined, headers: Record<string, string> = {}) =>
    ({ worker: { orgId: ORG, auditId }, headers }) as never;

  it('token for another audit => 403 on both routes, service not called', async () => {
    const { ctl, svc } = makeCtl();
    await expect(ctl.ingestDependencies(req(OTHER_AUDIT), AUDIT, body())).rejects.toThrow(ForbiddenException);
    await expect(ctl.registerArtifact(req(OTHER_AUDIT), AUDIT, artifact())).rejects.toThrow(ForbiddenException);
    expect(svc.ingestDependencies).not.toHaveBeenCalled();
    expect(svc.registerArtifact).not.toHaveBeenCalled();
  });

  it('non-UUID audit id => 400', async () => {
    const { ctl } = makeCtl();
    await expect(ctl.ingestDependencies(req(AUDIT), 'nope', body())).rejects.toThrow(BadRequestException);
  });

  it('declared Content-Length above 15 MB => 413', async () => {
    const { ctl, svc } = makeCtl();
    await expect(
      ctl.ingestDependencies(req(AUDIT, { 'content-length': String(16 * 1024 * 1024) }), AUDIT, body()),
    ).rejects.toMatchObject({ status: 413 });
    expect(svc.ingestDependencies).not.toHaveBeenCalled();
  });

  it('matching token delegates with the token org', async () => {
    const { ctl, svc } = makeCtl();
    await ctl.ingestDependencies(req(AUDIT), AUDIT, body());
    await ctl.registerArtifact(req(AUDIT), AUDIT, artifact());
    expect(svc.ingestDependencies).toHaveBeenCalledWith(ORG, AUDIT, expect.anything());
    expect(svc.registerArtifact).toHaveBeenCalledWith(ORG, AUDIT, expect.anything());
  });
});
