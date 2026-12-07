import { BadRequestException } from '@nestjs/common';
import { SecurityModulesController } from './security-modules.controller';
import type { AuthUser } from '../auth';

const user: AuthUser = {
  userId: '22222222-2222-4222-8222-222222222222',
  orgId: '11111111-1111-4111-8111-111111111111',
  role: 'owner',
  sessionId: 's1',
};
const PID = '33333333-3333-4333-8333-333333333333';

function make() {
  const svc = { appsec: jest.fn(async () => ({})), infrastructure: jest.fn(async () => ({})) };
  return { ctrl: new SecurityModulesController(svc as never), svc };
}

describe('SecurityModulesController', () => {
  it('rejects a non-UUID projectId on both routes', () => {
    const { ctrl, svc } = make();
    expect(() => ctrl.appsec(user, 'nope')).toThrow(BadRequestException);
    expect(() => ctrl.infrastructure(user, "1' OR '1'='1")).toThrow(BadRequestException);
    expect(svc.appsec).not.toHaveBeenCalled();
    expect(svc.infrastructure).not.toHaveBeenCalled();
  });

  it('passes a valid or missing projectId to the service', async () => {
    const { ctrl, svc } = make();
    await ctrl.appsec(user, PID);
    await ctrl.infrastructure(user);
    expect(svc.appsec).toHaveBeenCalledWith(user, PID);
    expect(svc.infrastructure).toHaveBeenCalledWith(user, undefined);
  });
});
