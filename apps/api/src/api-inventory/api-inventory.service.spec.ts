// Written, not yet run (jest, same style as security-modules.service.spec.ts).
import { NotFoundException } from '@nestjs/common';
import { ApiInventoryController } from './api-inventory.controller';
import { ApiInventoryService } from './api-inventory.service';
import { deriveInventoryCheck, toColumnDtos, toEndpointDto, NO_ROUTES_REASON } from './api-inventory.mapper';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const PID = '33333333-3333-4333-8333-333333333333';
const AID = '55555555-5555-4555-8555-555555555555';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

const projectRow = (over: Record<string, unknown> = {}) => ({
  project_id: PID,
  project_name: 'Demo',
  audit_id: AID,
  audit_finished_at: new Date('2026-01-02T00:00:00Z'),
  module_status: 'completed',
  reason_code: null,
  reason: null,
  ...over,
});
const epRow = (over: Record<string, unknown> = {}) => ({
  id: '66666666-6666-4666-8666-666666666666',
  audit_id: AID,
  method: 'GET',
  path: '/users/:id',
  framework: 'express',
  file_path: 'src/users.ts',
  line: 3,
  auth: 'none_detected',
  params: ['id'],
  ...over,
});

function setup(opts: { projects: unknown[]; endpoints?: unknown[]; frameworks?: unknown[]; entities?: unknown[]; relations?: unknown[]; sources?: unknown[] }) {
  const query = jest.fn(async (sql: string, _p?: unknown[]) => {
    if (sql.includes('FROM projects p')) return { rows: opts.projects };
    if (sql.includes('count(*)') && sql.includes('FROM audit_findings')) return { rows: [] };
    if (sql.includes('FROM audit_findings')) return { rows: [] };
    if (sql.includes('FROM api_endpoints') && sql.includes('GROUP BY')) return { rows: opts.frameworks ?? [] };
    if (sql.includes('FROM api_endpoints')) return { rows: opts.endpoints ?? [] };
    if (sql.includes('FROM db_entities') && sql.includes('GROUP BY')) return { rows: opts.sources ?? [] };
    if (sql.includes('FROM db_entities')) return { rows: opts.entities ?? [] };
    if (sql.includes('FROM db_relations')) return { rows: opts.relations ?? [] };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { svc: new ApiInventoryService({ withTenant } as never), query, withTenant };
}

describe('ApiInventoryService.apiInventory', () => {
  it('no audit yet: not_assessed / no_audit_yet, nothing queried beyond the project list', async () => {
    const { svc, query } = setup({ projects: [projectRow({ audit_id: null, audit_finished_at: null, module_status: null })] });
    const r = await svc.apiInventory(user);
    const p = r.projects[0]!;
    expect(p.checks[0]).toMatchObject({ checkId: 'api_inventory', outcome: 'not_assessed', reasonCode: 'no_audit_yet' });
    expect(p.inventory).toMatchObject({ auditId: null, endpoints: [], total: 0, truncated: false });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('completed with endpoints: passed, listed with true total and frameworks, bound parameters only', async () => {
    const { svc, query } = setup({
      projects: [projectRow()],
      endpoints: [epRow(), epRow({ id: '77777777-7777-4777-8777-777777777777', line: 9, method: 'POST', framework: 'fastify' })],
      frameworks: [
        { audit_id: AID, framework: 'express', n: 1 },
        { audit_id: AID, framework: 'fastify', n: '1' }, // pg may return counts as strings
      ],
    });
    const r = await svc.apiInventory(user, PID);
    const p = r.projects[0]!;
    expect(p.checks[0]!.outcome).toBe('passed');
    expect(p.inventory.total).toBe(2);
    expect(p.inventory.frameworks).toEqual(['express', 'fastify']);
    expect(p.inventory.truncated).toBe(false);
    expect(p.inventory.endpoints[0]).toMatchObject({ method: 'GET', auth: 'none_detected', file: 'src/users.ts' });
    for (const [sql] of query.mock.calls) expect(sql).not.toContain('/users/:id');
  });

  it('completed with zero endpoints is not_assessed (unsupported framework), never passed', async () => {
    const { svc } = setup({ projects: [projectRow()] });
    const c = (await svc.apiInventory(user)).projects[0]!.checks[0]!;
    expect(c).toMatchObject({ outcome: 'not_assessed', reasonCode: 'unsupported_framework', reason: NO_ROUTES_REASON });
  });

  it('error / not_assessed module states keep their own outcome and reason', async () => {
    const e = setup({ projects: [projectRow({ module_status: 'error', reason_code: 'scanner_error', reason: 'scanner failed' })] });
    expect((await e.svc.apiInventory(user)).projects[0]!.checks[0]).toMatchObject({ outcome: 'error', reasonCode: 'scanner_error' });
    const n = setup({ projects: [projectRow({ module_status: 'skipped' })] });
    expect((await n.svc.apiInventory(user)).projects[0]!.checks[0]!.outcome).toBe('not_assessed');
  });

  it('marks the list truncated when the audit holds the ingest cap or more rows than were listed', async () => {
    const capped = setup({ projects: [projectRow()], endpoints: [epRow()], frameworks: [{ audit_id: AID, framework: 'express', n: 5000 }] });
    expect((await capped.svc.apiInventory(user, PID)).projects[0]!.inventory.truncated).toBe(true);
    const more = setup({ projects: [projectRow()], endpoints: [epRow()], frameworks: [{ audit_id: AID, framework: 'express', n: 40 }] });
    const p = (await more.svc.apiInventory(user)).projects[0]!;
    expect(p.inventory.total).toBe(40);
    expect(p.inventory.truncated).toBe(true);
  });

  it('a specific project that is hidden or missing is a 404', async () => {
    await expect(setup({ projects: [] }).svc.apiInventory(user, PID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('applies the shorter list cap when no project is selected', async () => {
    const all = setup({ projects: [projectRow()] });
    await all.svc.apiInventory(user);
    const call = all.query.mock.calls.find(([sql]) => sql.includes('FROM api_endpoints') && !sql.includes('GROUP BY'))!;
    expect(call[1]).toEqual([[AID], 500]);
    const one = setup({ projects: [projectRow()] });
    await one.svc.apiInventory(user, PID);
    expect(one.query.mock.calls.find(([sql]) => sql.includes('FROM api_endpoints') && !sql.includes('GROUP BY'))![1]).toEqual([[AID], 5000]);
  });
});

describe('ApiInventoryService.database', () => {
  const entityRow = (over: Record<string, unknown> = {}) => ({
    audit_id: AID,
    name: 'users',
    kind: 'table',
    source: 'sql_migration',
    columns: [{ name: 'id', type: 'uuid', nullable: false, primaryKey: true }, 'garbage', { name: 5 }],
    file_path: 'db/0001.sql',
    ...over,
  });

  it('returns entities (malformed column elements dropped), relations and sources', async () => {
    const { svc } = setup({
      projects: [projectRow({})],
      entities: [entityRow()],
      relations: [{ audit_id: AID, from_name: 'orders', to_name: 'users', via: 'user_id' }],
      sources: [{ audit_id: AID, source: 'sql_migration', n: 1 }],
    });
    const p = (await svc.database(user, PID)).projects[0]!;
    expect(p.checks[0]).toMatchObject({ checkId: 'db_schema_extract', outcome: 'passed' });
    expect(p.schema.entities[0]!.columns).toEqual([{ name: 'id', type: 'uuid', nullable: false, primaryKey: true }]);
    expect(p.schema.relations).toEqual([{ from: 'orders', to: 'users', via: 'user_id' }]);
    expect(p.schema.sources).toEqual(['sql_migration']);
    expect(p.schema.truncated).toBe(false);
  });

  it('completed with no entities is not_assessed, and no audit is not_assessed', async () => {
    const a = setup({ projects: [projectRow()] });
    expect((await a.svc.database(user)).projects[0]!.checks[0]).toMatchObject({ outcome: 'not_assessed', reasonCode: 'unsupported_framework' });
    const b = setup({ projects: [projectRow({ audit_id: null, audit_finished_at: null, module_status: null })] });
    expect((await b.svc.database(user)).projects[0]!.checks[0]).toMatchObject({ outcome: 'not_assessed', reasonCode: 'no_audit_yet' });
  });

  it('404 for a hidden project', async () => {
    await expect(setup({ projects: [] }).svc.database(user, PID)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('mapper helpers', () => {
  it('deriveInventoryCheck: findings make a completed, non-empty inventory failed', () => {
    const spec = { checkId: 'api_inventory', checkName: 'x', incompleteReason: 'r' };
    const mod = { module_status: 'completed', reason_code: null, reason: null };
    expect(deriveInventoryCheck(spec, mod, 2, 5, 'e').outcome).toBe('failed');
    expect(deriveInventoryCheck(spec, mod, 0, 5, 'e').outcome).toBe('passed');
    expect(deriveInventoryCheck(spec, mod, 0, 0, 'e').outcome).toBe('not_assessed');
  });

  it('toEndpointDto degrades an unexpected auth value to unknown', () => {
    expect(toEndpointDto(epRow({ auth: 'public' }) as never, { scrubbed: 0 }).auth).toBe('unknown');
  });

  it('toColumnDtos tolerates non-arrays and caps the count', () => {
    expect(toColumnDtos(null, { scrubbed: 0 })).toEqual([]);
    const many = Array.from({ length: 900 }, () => ({ name: 'c', type: 't', nullable: null, primaryKey: false }));
    expect(toColumnDtos(many, { scrubbed: 0 })).toHaveLength(500);
  });
});

describe('ApiInventoryController', () => {
  const svc = { apiInventory: jest.fn(async () => ({})), database: jest.fn(async () => ({})) };
  const ctl = new ApiInventoryController(svc as never);
  it('rejects a non-UUID projectId with 400 and forwards a valid one', () => {
    expect(() => ctl.apiInventory(user, 'nope')).toThrow('projectId must be a UUID');
    expect(() => ctl.database(user, '1; DROP TABLE')).toThrow('projectId must be a UUID');
    void ctl.apiInventory(user, PID);
    expect(svc.apiInventory).toHaveBeenCalledWith(user, PID);
  });
});
