import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { AiEnabledGuard, AiWorkerEnabledGuard } from './ai-enabled.guard';
import { isAiEnabled } from './ai-flags';
import { AiTriageHook } from './ai-triage.hook';
import { AiTriageService } from './ai-triage.service';

// Written, not run. FEATURE_AI_ENABLED gate, enforced at three layers: flag reader, guard, service, finish hook.
const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';

afterEach(() => {
  delete process.env.FEATURE_AI_ENABLED;
});

describe('isAiEnabled', () => {
  it('is OFF by default and for anything except the exact text true', () => {
    expect(isAiEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    for (const v of ['', 'false', '0', 'TRUE', 'True', 'yes', '1', ' true']) {
      expect(isAiEnabled({ FEATURE_AI_ENABLED: v } as NodeJS.ProcessEnv)).toBe(false);
    }
    expect(isAiEnabled({ FEATURE_AI_ENABLED: 'true' } as NodeJS.ProcessEnv)).toBe(true);
  });
});

describe('AiEnabledGuard (customer routes)', () => {
  it('throws 503 ai_disabled while the flag is off', () => {
    expect.assertions(2);
    try {
      new AiEnabledGuard().canActivate();
    } catch (e) {
      expect(e).toBeInstanceOf(ServiceUnavailableException);
      expect((e as ServiceUnavailableException).getResponse()).toMatchObject({ code: 'ai_disabled' });
    }
  });
});

describe('AiWorkerEnabledGuard (internal worker routes)', () => {
  it('throws 409 ai_disabled while the flag is off', () => {
    expect.assertions(2);
    try {
      new AiWorkerEnabledGuard().canActivate();
    } catch (e) {
      expect(e).toBeInstanceOf(ConflictException);
      expect((e as ConflictException).getResponse()).toMatchObject({ code: 'ai_disabled' });
    }
  });
  it('passes when the flag is on', () => {
    process.env.FEATURE_AI_ENABLED = 'true';
    expect(new AiEnabledGuard().canActivate()).toBe(true);
    expect(new AiWorkerEnabledGuard().canActivate()).toBe(true);
  });
});

describe('AiTriageService with the flag off', () => {
  const gateway = { complete: jest.fn() };
  const db = { withTenant: jest.fn() };
  const svc = new AiTriageService(db as never, gateway as never, {} as never, {} as never);

  it('every entry point refuses, and neither the gateway nor the database is touched', async () => {
    const user = { userId: ORG, orgId: ORG, role: 'member', sessionId: 's' } as never;
    await expect(svc.plan(ORG, AUDIT)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.triageBatch(ORG, AUDIT, [AUDIT])).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.correlate(ORG, AUDIT)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.narrate(ORG, AUDIT)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.explainOnDemand(user, AUDIT)).rejects.toBeInstanceOf(ConflictException);
    expect(gateway.complete).not.toHaveBeenCalled();
    expect(db.withTenant).not.toHaveBeenCalled();
  });
});

describe('AiTriageHook (finish hook, order 30)', () => {
  const ctx = (finalStatus = 'completed') => ({ client: {} as never, orgId: ORG, auditId: AUDIT, projectId: 'p', snapshotId: 's', finalStatus });
  const make = (policy?: { isAiAllowed: jest.Mock }) => {
    const registry = { register: jest.fn() };
    const repo = { insertRun: jest.fn(async () => undefined) };
    const producer = { enqueue: jest.fn(async () => undefined) };
    const hook = new AiTriageHook(registry as never, repo as never, producer as never, policy as never);
    return { hook, registry, repo, producer };
  };

  it('runs after promotion (10) and scores (20) and registers itself', () => {
    const { hook, registry } = make();
    expect(hook.order).toBe(30);
    hook.onModuleInit();
    expect(registry.register).toHaveBeenCalledWith(hook);
  });

  it('flag off: records a skipped/feature_disabled row and enqueues nothing', async () => {
    const { hook, repo, producer } = make();
    await hook.run(ctx());
    expect(producer.enqueue).not.toHaveBeenCalled();
    expect(repo.insertRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ state: 'skipped', reasonCode: 'feature_disabled' }));
  });

  it('flag on, audit failed or cancelled: skipped/audit_not_final', async () => {
    process.env.FEATURE_AI_ENABLED = 'true';
    for (const s of ['failed', 'cancelled']) {
      const { hook, repo, producer } = make();
      await hook.run(ctx(s));
      expect(producer.enqueue).not.toHaveBeenCalled();
      expect(repo.insertRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ reasonCode: 'audit_not_final' }));
    }
  });

  it('flag on, policy blocks: skipped/policy_blocked and nothing is enqueued', async () => {
    process.env.FEATURE_AI_ENABLED = 'true';
    const { hook, repo, producer } = make({ isAiAllowed: jest.fn(async () => false) });
    await hook.run(ctx());
    expect(producer.enqueue).not.toHaveBeenCalled();
    expect(repo.insertRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ reasonCode: 'policy_blocked' }));
  });

  it('flag on, allowed: enqueues once and records queued', async () => {
    process.env.FEATURE_AI_ENABLED = 'true';
    const { hook, repo, producer } = make({ isAiAllowed: jest.fn(async () => true) });
    await hook.run(ctx('completed_partial'));
    expect(producer.enqueue).toHaveBeenCalledWith({ orgId: ORG, auditId: AUDIT });
    expect(repo.insertRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ state: 'queued' }));
  });

  it('an enqueue failure never throws (the audit still finishes) and is recorded as failed/queue_error', async () => {
    process.env.FEATURE_AI_ENABLED = 'true';
    const { hook, repo, producer } = make();
    producer.enqueue.mockRejectedValueOnce(new Error('redis down'));
    await expect(hook.run(ctx())).resolves.toBeUndefined();
    expect(repo.insertRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ state: 'failed', reasonCode: 'queue_error' }));
  });
});
