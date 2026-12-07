import { BadRequestException } from '@nestjs/common';
import { AuditCreateRequestSchema, AuditPlanRequestSchema } from '@audit/shared';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { SessionGuard } from '../auth';
import { AuditsController } from './audits.controller';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const PID = '33333333-3333-4333-8333-333333333333';
const AID = '55555555-5555-4555-8555-555555555555';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

function makeController() {
  const svc = {
    plan: jest.fn(async () => ({ plan: true })),
    create: jest.fn(async () => ({ id: AID })),
    list: jest.fn(async () => ({ audits: [] })),
    get: jest.fn(async () => ({ id: AID })),
    cancel: jest.fn(async () => ({ id: AID })),
    detection: jest.fn(async () => ({ detection: null, snapshotId: null })),
  };
  return { svc, ctl: new AuditsController(svc as never) };
}

describe('AuditsController', () => {
  it('is protected by SessionGuard', () => {
    const guards = Reflect.getMetadata('__guards__', AuditsController) as unknown[];
    expect(guards).toContain(SessionGuard);
  });

  it('delegates with the authenticated user', async () => {
    const { svc, ctl } = makeController();
    await ctl.plan(user, { projectId: PID, profile: 'quick' });
    await ctl.create(user, { projectId: PID, profile: 'quick' });
    await ctl.get(user, AID);
    await ctl.cancel(user, AID);
    await ctl.detection(user, PID);
    await ctl.list(user, PID);
    expect(svc.plan).toHaveBeenCalledWith(user, { projectId: PID, profile: 'quick' });
    expect(svc.create).toHaveBeenCalledWith(user, { projectId: PID, profile: 'quick' });
    expect(svc.get).toHaveBeenCalledWith(user, AID);
    expect(svc.cancel).toHaveBeenCalledWith(user, AID);
    expect(svc.detection).toHaveBeenCalledWith(user, PID);
    expect(svc.list).toHaveBeenCalledWith(user, PID);
  });

  it('list without projectId passes undefined; a malformed projectId is 400', () => {
    const { svc, ctl } = makeController();
    void ctl.list(user, undefined);
    expect(svc.list).toHaveBeenCalledWith(user, undefined);
    expect(() => ctl.list(user, 'not-a-uuid')).toThrow(BadRequestException);
  });

  it('body pipes reject bad input with 400 and accept a valid request', () => {
    const plan = new ZodValidationPipe(AuditPlanRequestSchema);
    const create = new ZodValidationPipe(AuditCreateRequestSchema);
    expect(() => plan.transform({ projectId: 'nope', profile: 'quick' })).toThrow(BadRequestException);
    expect(() => create.transform({ projectId: PID, profile: 'bogus' })).toThrow(BadRequestException);
    expect(plan.transform({ projectId: PID, profile: 'quick' })).toMatchObject({ projectId: PID });
  });
});
