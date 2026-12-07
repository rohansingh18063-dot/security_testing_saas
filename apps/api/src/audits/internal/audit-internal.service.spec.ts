import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AuditInternalController } from './audit-internal.controller';
import { AuditInternalService } from './audit-internal.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const OTHER_AUDIT = '33333333-3333-4333-8333-333333333333';
const SNAP = '44444444-4444-4444-8444-444444444444';
const PROJECT = '55555555-5555-4555-8555-555555555555';

interface Script {
  auditStatus?: string;
  cancelRequested?: boolean;
  moduleStatus?: string | null; // status of the single module row (null = no row)
  attempts?: number;
  moduleStatuses?: string[]; // rows read back by finalize
}

// Fake DbService + events: SQL is routed by substring, every statement is recorded.
function makeSvc(s: Script) {
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.includes('FROM audits WHERE id = $1 AND org_id = $2 FOR UPDATE')) {
      return {
        rows: [
          { id: AUDIT, status: s.auditStatus ?? 'running', cancel_requested: s.cancelRequested ?? false, snapshot_id: SNAP, project_id: PROJECT },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM audit_modules') && sql.includes('FOR UPDATE')) {
      return s.moduleStatus === null
        ? { rows: [], rowCount: 0 }
        : { rows: [{ id: 'row-1', module_id: '06', status: s.moduleStatus ?? 'pending', attempts: s.attempts ?? 0 }], rowCount: 1 };
    }
    if (sql.includes('SELECT status FROM audit_modules')) {
      return { rows: (s.moduleStatuses ?? []).map((status) => ({ status })), rowCount: 0 };
    }
    if (sql.includes('UPDATE audit_modules') && sql.includes('RETURNING')) return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 0 };
  });
  const db = { withTenant: jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  let seq = 0;
  const events = { append: jest.fn(async () => ({ seq: ++seq })), notify: jest.fn(async () => undefined) };
  const finishHooks = { runAll: jest.fn(async () => undefined) };
  const svc = new AuditInternalService(db as never, events as never, finishHooks as never);
  const sqls = () => query.mock.calls.map((c) => c[0] as string);
  return { svc, db, events, query, sqls };
}

describe('AuditInternalService.updateModule', () => {
  it('rejects an illegal transition with 409 and writes nothing', async () => {
    const m = makeSvc({ moduleStatus: 'completed' });
    await expect(m.svc.updateModule(ORG, AUDIT, '06', { status: 'error', errorKind: 'tool' })).rejects.toThrow(
      ConflictException,
    );
    expect(m.sqls().some((q) => q.startsWith('UPDATE audit_modules'))).toBe(false);
    expect(m.events.append).not.toHaveBeenCalled();
  });

  it('rejects pending -> pending', async () => {
    const m = makeSvc({ moduleStatus: 'pending' });
    await expect(m.svc.updateModule(ORG, AUDIT, '06', { status: 'pending' })).rejects.toThrow(ConflictException);
  });

  it('is idempotent when the same terminal status is repeated (no update, no event)', async () => {
    const m = makeSvc({ moduleStatus: 'not_assessed', auditStatus: 'completed_partial' });
    const res = await m.svc.updateModule(ORG, AUDIT, '06', { status: 'not_assessed', reasonCode: 'module_not_implemented' });
    expect(res).toEqual({ cancelRequested: false });
    expect(m.sqls().some((q) => q.startsWith('UPDATE audit_modules'))).toBe(false);
    expect(m.events.append).not.toHaveBeenCalled();
  });

  it('pending -> running increments attempts, appends module.started and notifies after the transaction', async () => {
    const m = makeSvc({ moduleStatus: 'pending', attempts: 0 });
    await m.svc.updateModule(ORG, AUDIT, '06', { status: 'running' });
    expect(m.sqls().some((q) => q.includes('attempts = attempts + 1'))).toBe(true);
    expect(m.events.append).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ orgId: ORG, auditId: AUDIT, type: 'module.started' }),
    );
    expect(m.events.notify).toHaveBeenCalledWith(AUDIT, 1);
  });

  it('records not_assessed with its reason code and emits module.not_assessed', async () => {
    const m = makeSvc({ moduleStatus: 'running', attempts: 1 });
    await m.svc.updateModule(ORG, AUDIT, '06', {
      status: 'not_assessed',
      reasonCode: 'module_not_implemented',
      reason: 'Not built yet - planned for Phase 1',
    });
    const upd = m.query.mock.calls.find((c) => (c[0] as string).startsWith('UPDATE audit_modules'))!;
    expect(upd[1]).toEqual(expect.arrayContaining(['not_assessed', 'module_not_implemented']));
    expect(m.events.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: 'module.not_assessed' }));
  });

  it('requires errorKind for error', async () => {
    const m = makeSvc({ moduleStatus: 'running' });
    await expect(m.svc.updateModule(ORG, AUDIT, '06', { status: 'error' })).rejects.toThrow(BadRequestException);
  });

  it('refuses a retry once attempts are exhausted', async () => {
    const m = makeSvc({ moduleStatus: 'running', attempts: 3 });
    await expect(m.svc.updateModule(ORG, AUDIT, '06', { status: 'pending', errorKind: 'infra' })).rejects.toThrow(
      ConflictException,
    );
  });

  it('refuses updates while the audit is not running', async () => {
    const m = makeSvc({ moduleStatus: 'pending', auditStatus: 'cancelled' });
    await expect(m.svc.updateModule(ORG, AUDIT, '06', { status: 'running' })).rejects.toThrow(ConflictException);
  });

  it('reports cancelRequested back to the worker', async () => {
    const m = makeSvc({ moduleStatus: 'pending', cancelRequested: true });
    await expect(m.svc.updateModule(ORG, AUDIT, '06', { status: 'running' })).resolves.toEqual({ cancelRequested: true });
  });
});

describe('AuditInternalService.finish', () => {
  const finalOf = (m: ReturnType<typeof makeSvc>) => {
    const upd = m.query.mock.calls.find((c) => (c[0] as string).startsWith('UPDATE audits SET status'))!;
    return (upd[1] as unknown[])[2];
  };

  it('computes completed_partial when modules are not_assessed (never completed)', async () => {
    const m = makeSvc({ moduleStatuses: ['not_assessed', 'not_assessed', 'not_applicable'] });
    await m.svc.finish(ORG, AUDIT, {});
    expect(finalOf(m)).toBe('completed_partial');
    expect(m.events.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: 'audit.completed' }));
  });

  it('computes completed only when every module is completed or not_applicable', async () => {
    const m = makeSvc({ moduleStatuses: ['completed', 'not_applicable'] });
    await m.svc.finish(ORG, AUDIT, {});
    expect(finalOf(m)).toBe('completed');
  });

  it('computes failed on orchestration failure and appends audit.failed', async () => {
    const m = makeSvc({ moduleStatuses: ['error'] });
    await m.svc.finish(ORG, AUDIT, { orchestrationFailed: true, errorMessage: 'boom' });
    expect(finalOf(m)).toBe('failed');
    expect(m.events.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: 'audit.failed' }));
  });

  it('computes cancelled when cancel was requested and modules were left unfinished', async () => {
    const m = makeSvc({ cancelRequested: true, moduleStatuses: ['completed', 'cancelled'] });
    await m.svc.finish(ORG, AUDIT, {});
    expect(finalOf(m)).toBe('cancelled');
    expect(m.events.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: 'audit.cancelled' }));
  });

  it('is a no-op on an already terminal audit', async () => {
    const m = makeSvc({ auditStatus: 'completed_partial' });
    await m.svc.finish(ORG, AUDIT, {});
    expect(m.sqls().some((q) => q.startsWith('UPDATE'))).toBe(false);
    expect(m.events.append).not.toHaveBeenCalled();
  });
});

describe('AuditInternalController token binding', () => {
  const svc = {
    getRunSpec: jest.fn(),
    updateModule: jest.fn(),
    heartbeat: jest.fn(),
    finish: jest.fn(),
    recordDetection: jest.fn(),
  };
  const ctrl = new AuditInternalController(svc as never);
  const req = (w: Record<string, unknown>) => ({ headers: {}, worker: w }) as never;

  beforeEach(() => jest.clearAllMocks());

  it('returns 403 when the token auditId differs from the :id param', async () => {
    const r = req({ orgId: ORG, scope: 'audit', auditId: OTHER_AUDIT });
    await expect(ctrl.runSpec(r, AUDIT)).rejects.toThrow(ForbiddenException);
    await expect(ctrl.moduleStatus(r, AUDIT, '06', { status: 'running' })).rejects.toThrow(ForbiddenException);
    await expect(ctrl.heartbeat(r, AUDIT, {})).rejects.toThrow(ForbiddenException);
    await expect(ctrl.finish(r, AUDIT, {})).rejects.toThrow(ForbiddenException);
    expect(svc.getRunSpec).not.toHaveBeenCalled();
  });

  it('returns 403 when the token carries no auditId at all', async () => {
    await expect(ctrl.runSpec(req({ orgId: ORG, scope: 'audit' }), AUDIT)).rejects.toThrow(ForbiddenException);
  });

  it('passes the token org (not anything from the request) to the service', async () => {
    svc.getRunSpec.mockResolvedValue({});
    await ctrl.runSpec(req({ orgId: ORG, scope: 'audit', auditId: AUDIT }), AUDIT);
    expect(svc.getRunSpec).toHaveBeenCalledWith(ORG, AUDIT);
  });

  it('returns 403 when the detect token snapshotId differs from the body', async () => {
    const body = {
      snapshotId: SNAP,
      detectorVersion: '1',
      detected: {
        detectorVersion: '1',
        languages: [],
        frameworks: [],
        packageManagers: [],
        infra: { docker: false, dockerCompose: false, terraform: false, kubernetes: false, githubActions: false, evidence: [] },
        monorepo: { isMonorepo: false, workspaces: [] },
        projectType: 'unknown',
        stats: { filesScanned: 0, filesSkipped: 0 },
        unsupported: [],
        unknown: [],
      },
    };
    await expect(
      ctrl.detectResult(req({ orgId: ORG, scope: 'detect', snapshotId: OTHER_AUDIT }), body),
    ).rejects.toThrow(ForbiddenException);
    expect(svc.recordDetection).not.toHaveBeenCalled();
  });

  it('rejects a malformed body with 400 after the token check', async () => {
    const r = req({ orgId: ORG, scope: 'audit', auditId: AUDIT });
    await expect(ctrl.moduleStatus(r, AUDIT, '06', { status: 'bogus' })).rejects.toThrow(BadRequestException);
  });
});
