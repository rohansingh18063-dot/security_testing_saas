import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AiInternalController } from './ai-internal.controller';
import { ORG_A, ORG_B, AUDIT_1 } from './testing/fixtures';

const OTHER_AUDIT = '55555555-5555-4555-8555-555555555555';
const body = (over: Record<string, unknown> = {}) => ({
  purpose: 'triage',
  system: 'Classify.',
  messages: [{ role: 'user', content: 'hi' }],
  maxOutputTokens: 100,
  contextRefs: [],
  ...over,
});
const worker = (over: Record<string, unknown> = {}) => ({ worker: { orgId: ORG_A, scope: 'ai', ...over } }) as never;

function setup() {
  const gateway = { complete: jest.fn(async () => ({ text: 'ok' })), budgetStatus: jest.fn(async () => ({ allowed: true })) };
  return { gateway, ctrl: new AiInternalController(gateway as never) };
}

describe('AiInternalController', () => {
  it('takes orgId from the token and ignores any orgId in the body (strict schema rejects it)', async () => {
    const { ctrl, gateway } = setup();
    await ctrl.complete(worker(), body());
    expect(gateway.complete).toHaveBeenCalledWith(expect.objectContaining({ orgId: ORG_A }));
    await expect(ctrl.complete(worker(), body({ orgId: ORG_B }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('an audit-bound token is attributed to its audit and cannot spend another audit budget', async () => {
    const { ctrl, gateway } = setup();
    await ctrl.complete(worker({ auditId: AUDIT_1 }), body());
    expect(gateway.complete).toHaveBeenLastCalledWith(expect.objectContaining({ auditId: AUDIT_1 }));
    await ctrl.complete(worker({ auditId: AUDIT_1 }), body({ auditId: AUDIT_1 }));
    await expect(ctrl.complete(worker({ auditId: AUDIT_1 }), body({ auditId: OTHER_AUDIT }))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.budget(worker({ auditId: AUDIT_1 }), { auditId: OTHER_AUDIT })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('fails closed when the worker guard did not run', async () => {
    const { ctrl } = setup();
    await expect(ctrl.complete({} as never, body())).rejects.toThrow(/WorkerTokenGuard/);
  });

  it('validation errors never echo submitted values', async () => {
    const { ctrl } = setup();
    let message = '';
    try {
      await ctrl.complete(worker(), body({ system: 42, leaked: 'SECRET_PROMPT_TEXT' }));
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/Invalid request/);
    expect(message).not.toContain('SECRET_PROMPT_TEXT');
  });
});
