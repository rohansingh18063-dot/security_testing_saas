// Written, not yet run (jest, same style as dependencies-internal.service.spec.ts).
import { BadRequestException, ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { ApiInventoryInternalController } from './api-inventory-internal.controller';
import { ApiInventoryInternalService } from './api-inventory-internal.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const OTHER_AUDIT = '33333333-3333-4333-8333-333333333333';

// Obviously fake repo text, used to prove nothing is logged or echoed.
const FAKE_PATH = '/fake-route-marker/:id';
const FAKE_TABLE = 'fake_table_marker';

const endpoint = (over: Record<string, unknown> = {}) => ({
  method: 'post',
  path: FAKE_PATH,
  framework: 'express',
  file: 'src/fake-dir-marker/routes.ts',
  line: 10,
  auth: 'none_detected',
  params: ['id'],
  ...over,
});
const apiBody = (endpoints: unknown[] = [endpoint()]) => ({ moduleId: '03', scanner: 'semgrep', scannerVersion: '0.0.0-test', endpoints });
const schemaBody = (over: Record<string, unknown> = {}) => ({
  moduleId: '04',
  scanner: 'own-parsers',
  scannerVersion: '0.0.0-test',
  entities: [
    {
      name: FAKE_TABLE,
      kind: 'table',
      source: 'sql_migration',
      columns: [{ name: 'id', type: 'uuid', nullable: false, primaryKey: true }],
      file: 'db/migrations/0001.sql',
    },
  ],
  relations: [{ from: FAKE_TABLE, to: 'other', via: null }],
  ...over,
});

interface Script {
  moduleStatus?: string | null; // null = no audit_modules row
  auditMissing?: boolean;
  dbError?: { code: string; message: string };
}

function makeSvc(s: Script = {}) {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    if (s.dbError && sql.startsWith('INSERT')) throw Object.assign(new Error(s.dbError.message), { code: s.dbError.code });
    if (sql.includes('FROM audits')) return s.auditMissing ? { rows: [], rowCount: 0 } : { rows: [{}], rowCount: 1 };
    if (sql.includes('FROM audit_modules')) {
      const status = s.moduleStatus === undefined ? 'running' : s.moduleStatus;
      return status === null ? { rows: [], rowCount: 0 } : { rows: [{ status }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT')) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { svc: new ApiInventoryInternalService({ withTenant } as never), query, calls, withTenant };
}

describe('ApiInventoryInternalService.ingestApiInventory', () => {
  it('inserts with bound parameters only and ON CONFLICT DO NOTHING (idempotent)', async () => {
    const { svc, calls } = makeSvc();
    const r = await svc.ingestApiInventory(ORG, AUDIT, apiBody());
    expect(r).toEqual({ received: 1, inserted: 1 });
    const ins = calls.find((c) => c.sql.startsWith('INSERT INTO api_endpoints'))!;
    expect(ins.sql).toContain('ON CONFLICT DO NOTHING');
    expect(ins.sql).not.toContain(FAKE_PATH); // repo text only ever travels as a parameter
    expect(ins.params).toContain(FAKE_PATH);
    expect(ins.params).toContain('POST'); // method normalised
  });

  it('checks module 03 is running, after the audit lock', async () => {
    const { svc, calls } = makeSvc();
    await svc.ingestApiInventory(ORG, AUDIT, apiBody());
    expect(calls.findIndex((c) => c.sql.includes('FROM audits'))).toBeLessThan(
      calls.findIndex((c) => c.sql.includes('FROM audit_modules')),
    );
    const mod = calls.find((c) => c.sql.includes('FROM audit_modules'))!;
    expect(mod.params).toEqual([AUDIT, '03', ORG]);
  });

  it('accepts an empty inventory and inserts nothing', async () => {
    const { svc, calls } = makeSvc();
    expect(await svc.ingestApiInventory(ORG, AUDIT, apiBody([]))).toEqual({ received: 0, inserted: 0 });
    expect(calls.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
  });

  it('splits more than 500 endpoints into several statements', async () => {
    const { svc, calls } = makeSvc();
    const many = Array.from({ length: 1201 }, (_, i) => endpoint({ line: i + 1 }));
    await svc.ingestApiInventory(ORG, AUDIT, apiBody(many));
    expect(calls.filter((c) => c.sql.startsWith('INSERT INTO api_endpoints'))).toHaveLength(3);
  });

  it('409 when the module is not running or not part of the audit; 404 for a missing audit', async () => {
    await expect(makeSvc({ moduleStatus: 'completed' }).svc.ingestApiInventory(ORG, AUDIT, apiBody())).rejects.toBeInstanceOf(ConflictException);
    await expect(makeSvc({ moduleStatus: null }).svc.ingestApiInventory(ORG, AUDIT, apiBody())).rejects.toBeInstanceOf(ConflictException);
    await expect(makeSvc({ auditMissing: true }).svc.ingestApiInventory(ORG, AUDIT, apiBody())).rejects.toMatchObject({ status: 404 });
  });

  it('400 for an invalid body, without echoing values and without touching the database', async () => {
    const { svc, withTenant } = makeSvc();
    const err = await svc.ingestApiInventory(ORG, AUDIT, apiBody([endpoint({ path: 'x\ny' + FAKE_PATH })])).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(JSON.stringify(err.getResponse())).not.toContain('fake-route-marker');
    expect(withTenant).not.toHaveBeenCalled();
    await expect(svc.ingestApiInventory(ORG, AUDIT, { ...apiBody(), moduleId: '04' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('turns a Postgres error into a generic 500 and logs the sqlstate only', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { svc } = makeSvc({ dbError: { code: '23514', message: `row ${FAKE_PATH} violates check` } });
    const err = await svc.ingestApiInventory(ORG, AUDIT, apiBody()).catch((e) => e);
    expect(err.status).toBe(500);
    expect(JSON.stringify(err.getResponse())).not.toContain('fake-route-marker');
    const logged = errorSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('sqlstate=23514');
    expect(logged).not.toContain('fake-route-marker');
    errorSpy.mockRestore();
  });

  it('never logs repo text on success', async () => {
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await makeSvc().svc.ingestApiInventory(ORG, AUDIT, apiBody());
    expect(logSpy.mock.calls.map((c) => String(c[0])).join('\n')).not.toContain('fake-route-marker');
    logSpy.mockRestore();
  });
});

describe('ApiInventoryInternalService.ingestDbSchema', () => {
  it('inserts entities (columns as a jsonb-cast parameter) and relations, checking module 04', async () => {
    const { svc, calls } = makeSvc();
    const r = await svc.ingestDbSchema(ORG, AUDIT, schemaBody());
    expect(r).toEqual({ entitiesInserted: 1, relationsInserted: 1 });
    expect(calls.find((c) => c.sql.includes('FROM audit_modules'))!.params).toEqual([AUDIT, '04', ORG]);
    const ent = calls.find((c) => c.sql.startsWith('INSERT INTO db_entities'))!;
    expect(ent.sql).toContain('::jsonb');
    expect(ent.sql).not.toContain(FAKE_TABLE);
    expect(ent.params).toContain('[{"name":"id","type":"uuid","nullable":false,"primaryKey":true}]');
    expect(calls.find((c) => c.sql.startsWith('INSERT INTO db_relations'))!.sql).toContain('ON CONFLICT DO NOTHING');
  });

  it('rejects a column default (strict schema) before any database access', async () => {
    const { svc, withTenant } = makeSvc();
    const bad = schemaBody({
      entities: [
        { name: 't', kind: 'table', source: 'prisma', file: 'schema.prisma', columns: [{ name: 'k', type: 'text', nullable: true, primaryKey: false, default: 'FAKE-SECRET-DEFAULT' }] },
      ],
    });
    await expect(svc.ingestDbSchema(ORG, AUDIT, bad)).rejects.toBeInstanceOf(BadRequestException);
    expect(withTenant).not.toHaveBeenCalled();
  });

  it('409 when module 04 is not running', async () => {
    await expect(makeSvc({ moduleStatus: 'error' }).svc.ingestDbSchema(ORG, AUDIT, schemaBody())).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('ApiInventoryInternalController', () => {
  const svc = { ingestApiInventory: jest.fn(async () => ({ received: 0, inserted: 0 })), ingestDbSchema: jest.fn(async () => ({ entitiesInserted: 0, relationsInserted: 0 })) };
  const ctl = new ApiInventoryInternalController(svc as never);
  const req = (auditId: string | undefined, headers: Record<string, string> = {}) => ({ headers, worker: { orgId: ORG, scope: 'audit', auditId } }) as never;

  it('passes the token org and audit id to the service', async () => {
    await ctl.ingestApiInventory(req(AUDIT), AUDIT, apiBody());
    expect(svc.ingestApiInventory).toHaveBeenCalledWith(ORG, AUDIT, expect.anything());
    await ctl.ingestDbSchema(req(AUDIT), AUDIT, schemaBody());
    expect(svc.ingestDbSchema).toHaveBeenCalledWith(ORG, AUDIT, expect.anything());
  });

  it('403 when the token is bound to another audit or to none', () => {
    expect(() => ctl.ingestApiInventory(req(OTHER_AUDIT), AUDIT, {})).toThrow(ForbiddenException);
    expect(() => ctl.ingestDbSchema(req(undefined), AUDIT, {})).toThrow(ForbiddenException);
  });

  it('400 for a non-UUID audit id and 413 for a declared oversized body', () => {
    expect(() => ctl.ingestApiInventory(req(AUDIT), 'not-a-uuid', {})).toThrow(BadRequestException);
    expect(() => ctl.ingestApiInventory(req(AUDIT, { 'content-length': String(21 * 1024 * 1024) }), AUDIT, {})).toThrow(
      expect.objectContaining({ status: 413 }),
    );
  });

  it('fails closed when the guard did not run', () => {
    expect(() => ctl.ingestApiInventory({ headers: {} } as never, AUDIT, {})).toThrow('WorkerTokenGuard did not run');
  });
});
