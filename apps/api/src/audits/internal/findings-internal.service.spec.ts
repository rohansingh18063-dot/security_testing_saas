import { BadRequestException, ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { FindingsInternalController } from './findings-internal.controller';
import { FindingsInternalService } from './findings-internal.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const OTHER_AUDIT = '33333333-3333-4333-8333-333333333333';

// Obviously fake values. The "secret" below is NOT a real credential.
const FAKE_PATH = 'src/config/fake-secret-path-marker.ts';
const MASKED = 'AKIA************';
const UNMASKED = 'AKIAFAKEFAKEFAKEFAKE';

const finding = (over: Record<string, unknown> = {}) => ({
  scanner: 'gitleaks',
  scannerVersion: '8.0.0-test',
  ruleId: 'aws-access-token',
  moduleId: '06',
  title: 'AWS access key in file',
  severity: 'high',
  confidence: 'likely',
  file: FAKE_PATH,
  line: 3,
  cwe: ['CWE-798'],
  evidence: { snippet: MASKED, masked: true },
  ...over,
});
const body = (findings: unknown[] = [finding()]) => ({
  moduleId: '06',
  scanner: 'gitleaks',
  scannerVersion: '8.0.0-test',
  findings,
});

interface Script {
  moduleStatus?: string | null; // null = no audit_modules row
  insertRowCount?: number; // rows the INSERT reports as inserted
  insertError?: { code: string; message: string };
}

function makeSvc(s: Script = {}) {
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.includes('FROM audits')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
    if (sql.includes('FROM audit_modules')) {
      return s.moduleStatus === null
        ? { rows: [], rowCount: 0 }
        : { rows: [{ status: s.moduleStatus ?? 'running' }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO audit_findings')) {
      if (s.insertError) throw Object.assign(new Error(s.insertError.message), { code: s.insertError.code });
      return { rows: [], rowCount: s.insertRowCount ?? 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const db = { withTenant: jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const svc = new FindingsInternalService(db as never);
  const inserts = () => query.mock.calls.filter((c) => (c[0] as string).includes('INSERT INTO audit_findings'));
  return { svc, db, query, inserts };
}

describe('FindingsInternalService.ingest', () => {
  let logSpies: jest.SpyInstance[];
  beforeEach(() => {
    logSpies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
  });
  afterEach(() => jest.restoreAllMocks());

  it('inserts the findings with one parameterized statement and returns the inserted count', async () => {
    const m = makeSvc({ insertRowCount: 2 });
    const res = await m.svc.ingest(ORG, AUDIT, body([finding(), finding({ line: 9 })]));
    expect(res).toEqual({ inserted: 2 });
    expect(m.inserts()).toHaveLength(1);
    const [sql, params] = m.inserts()[0] as [string, unknown[]];
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(sql).not.toContain(FAKE_PATH); // values travel as parameters, never inline
    expect(params).toContain(MASKED);
  });

  it('module 05 finding with a package field: package columns are bound, no evidence, no mask rules', async () => {
    const m = makeSvc({ insertRowCount: 1 });
    const f05 = {
      scanner: 'trivy',
      scannerVersion: '0.0.0-test',
      ruleId: 'CVE-0000-00000',
      moduleId: '05',
      title: 'example-pkg 1.0.0: fake advisory',
      severity: 'high',
      confidence: 'confirmed',
      file: 'package-lock.json',
      cwe: [],
      package: {
        ecosystem: 'npm',
        name: 'example-pkg',
        installedVersion: '1.0.0',
        fixedVersion: '1.0.1',
        advisoryIds: ['GHSA-fake'],
        cvssScore: 7.5,
      },
    };
    const res = await m.svc.ingest(ORG, AUDIT, {
      moduleId: '05',
      scanner: 'trivy',
      scannerVersion: '0.0.0-test',
      findings: [f05],
    });
    expect(res).toEqual({ inserted: 1 });
    const [sql, params] = m.inserts()[0] as [string, unknown[]];
    expect(sql).not.toContain('example-pkg');
    expect(params).toEqual(expect.arrayContaining(['npm', 'example-pkg', '1.0.0', '1.0.1', ['GHSA-fake'], 7.5]));
    expect(params).toHaveLength(21);
  });

  it('is idempotent: a re-post that conflicts everywhere reports 0 inserted', async () => {
    const m = makeSvc({ insertRowCount: 0 });
    await expect(m.svc.ingest(ORG, AUDIT, body())).resolves.toEqual({ inserted: 0 });
  });

  it('splits more than 500 findings into chunks and sums the inserted counts', async () => {
    const many = Array.from({ length: 1001 }, (_, i) => finding({ line: i + 1 }));
    const m = makeSvc({});
    m.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM audits')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      if (sql.includes('FROM audit_modules')) return { rows: [{ status: 'running' }], rowCount: 1 };
      return { rows: [], rowCount: (params?.length ?? 0) / 21 }; // every row inserted (21 columns per row)
    });
    const res = await m.svc.ingest(ORG, AUDIT, body(many));
    expect(res).toEqual({ inserted: 1001 });
    expect(m.inserts()).toHaveLength(3); // 500 + 500 + 1
  });

  it.each(['pending', 'completed', 'error', 'cancelled'])('module in status %s => 409 and no insert', async (st) => {
    const m = makeSvc({ moduleStatus: st });
    await expect(m.svc.ingest(ORG, AUDIT, body())).rejects.toThrow(ConflictException);
    expect(m.inserts()).toHaveLength(0);
  });

  it('missing module row => 409 and no insert', async () => {
    const m = makeSvc({ moduleStatus: null });
    await expect(m.svc.ingest(ORG, AUDIT, body())).rejects.toThrow(ConflictException);
    expect(m.inserts()).toHaveLength(0);
  });

  it('unmasked snippet => 400 unmasked_evidence, nothing inserted, DB never touched', async () => {
    const m = makeSvc();
    const bad = body([finding({ evidence: { snippet: UNMASKED, masked: true } })]);
    const err = await m.svc.ingest(ORG, AUDIT, bad).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({ code: 'unmasked_evidence' });
    expect(JSON.stringify((err as BadRequestException).getResponse())).not.toContain(UNMASKED);
    expect(m.db.withTenant).not.toHaveBeenCalled();
    expect(m.inserts()).toHaveLength(0);
  });

  it('masked flag false, or a raw field, for module 06 => 400 unmasked_evidence', async () => {
    const m = makeSvc();
    for (const f of [
      finding({ evidence: { snippet: MASKED, masked: false } }),
      finding({ raw: { Secret: UNMASKED } }),
    ]) {
      await expect(m.svc.ingest(ORG, AUDIT, body([f]))).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'unmasked_evidence' }),
      });
    }
    expect(m.db.withTenant).not.toHaveBeenCalled();
  });

  it('a DB check violation (23514) maps to 400 unmasked_evidence without echoing the DB message', async () => {
    const m = makeSvc({ insertError: { code: '23514', message: `Failing row contains (${UNMASKED})` } });
    const err = await m.svc.ingest(ORG, AUDIT, body()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({ code: 'unmasked_evidence' });
    expect(JSON.stringify((err as BadRequestException).getResponse())).not.toContain(UNMASKED);
  });

  it('rejects a finding whose moduleId differs from the body moduleId', async () => {
    const m = makeSvc();
    await expect(m.svc.ingest(ORG, AUDIT, body([finding({ moduleId: '05' })]))).rejects.toThrow(BadRequestException);
    expect(m.inserts()).toHaveLength(0);
  });

  it('never logs any finding field (counts and ids only), on success or failure', async () => {
    const fields = [FAKE_PATH, MASKED, UNMASKED, 'AWS access key in file', 'aws-access-token', 'CWE-798'];
    const ok = makeSvc({ insertRowCount: 1 });
    await ok.svc.ingest(ORG, AUDIT, body());
    const bad = makeSvc({ insertError: { code: '23514', message: `Failing row contains (${MASKED}, ${FAKE_PATH})` } });
    await bad.svc.ingest(ORG, AUDIT, body()).catch(() => undefined);
    await makeSvc().svc.ingest(ORG, AUDIT, body([finding({ evidence: { snippet: UNMASKED, masked: true } })])).catch(() => undefined);

    const logged = logSpies.flatMap((s) => s.mock.calls).map((c) => JSON.stringify(c));
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) for (const f of fields) expect(line).not.toContain(f);
  });
});

describe('FindingsInternalController token binding', () => {
  const makeCtl = () => {
    const svc = { ingest: jest.fn(async () => ({ inserted: 1 })) };
    return { svc, ctl: new FindingsInternalController(svc as never) };
  };
  const req = (auditId: string | undefined, headers: Record<string, string> = {}) =>
    ({ worker: { orgId: ORG, auditId }, headers }) as never;

  it('token for another audit => 403, service not called', async () => {
    const { ctl, svc } = makeCtl();
    await expect(ctl.ingest(req(OTHER_AUDIT), AUDIT, body())).rejects.toThrow(ForbiddenException);
    expect(svc.ingest).not.toHaveBeenCalled();
  });

  it('token without an audit id => 403', async () => {
    const { ctl } = makeCtl();
    await expect(ctl.ingest(req(undefined), AUDIT, body())).rejects.toThrow(ForbiddenException);
  });

  it('non-UUID audit id => 400', async () => {
    const { ctl } = makeCtl();
    await expect(ctl.ingest(req(AUDIT), 'nope', body())).rejects.toThrow(BadRequestException);
  });

  it('declared Content-Length above 5 MB => 413', async () => {
    const { ctl, svc } = makeCtl();
    await expect(
      ctl.ingest(req(AUDIT, { 'content-length': String(6 * 1024 * 1024) }), AUDIT, body()),
    ).rejects.toMatchObject({ status: 413 });
    expect(svc.ingest).not.toHaveBeenCalled();
  });

  it('matching token delegates with the token org', async () => {
    const { ctl, svc } = makeCtl();
    await expect(ctl.ingest(req(AUDIT), AUDIT, body())).resolves.toEqual({ inserted: 1 });
    expect(svc.ingest).toHaveBeenCalledWith(ORG, AUDIT, expect.anything());
  });
});
