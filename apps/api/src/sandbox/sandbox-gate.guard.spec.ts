import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { SandboxGateGuard } from './sandbox-gate.guard';
import { SandboxGateService } from './sandbox-gate.service';

const ctx = (authUser?: { orgId: string; userId: string }): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => ({ authUser }) }) }) as unknown as ExecutionContext;
const USER = { orgId: 'o', userId: 'u' };
const status = (over: Partial<ReturnType<typeof SandboxGateService.decide>>) =>
  ({ ...SandboxGateService.decide({ flagEnabled: true, g4Ref: 'G4-X', orgOptedIn: true, ackedRefs: ['G4-X'] }), ...over });
const guardWith = (s: unknown) => new SandboxGateGuard({ status: async () => s } as unknown as SandboxGateService);

describe('SandboxGateGuard', () => {
  it('flag off answers 503 mode_b_disabled', async () => {
    const s = SandboxGateService.decide({ flagEnabled: false, g4Ref: null, orgOptedIn: false, ackedRefs: [] });
    await expect(guardWith(s).canActivate(ctx(USER))).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it('flag on but org not opted in or not acknowledged is a 403', async () => {
    const s = SandboxGateService.decide({ flagEnabled: true, g4Ref: 'G4-X', orgOptedIn: false, ackedRefs: [] });
    await expect(guardWith(s).canActivate(ctx(USER))).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('no session user and gate errors fail closed', async () => {
    await expect(guardWith(status({})).canActivate(ctx(undefined))).rejects.toBeInstanceOf(ForbiddenException);
    const boom = new SandboxGateGuard({ status: async () => { throw new Error('db'); } } as unknown as SandboxGateService);
    await expect(boom.canActivate(ctx(USER))).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('all four parts open allows', async () => {
    await expect(guardWith(status({})).canActivate(ctx(USER))).resolves.toBe(true);
  });
});
