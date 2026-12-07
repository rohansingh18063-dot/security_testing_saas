import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionGuard, RequirePermission, AnyMember, AllowWithoutMfaEnrolment } from './permission.guard';
import { ORG, MEMBER } from './test-support';

// Guard behaviour with stubbed services. Written, not run.

function build(opts: { permissions: string[] | null; mfaBlocked?: boolean }) {
  const rbac = {
    permissionsFor: jest.fn(async () => (opts.permissions ? { baseRole: 'member' as const, permissions: new Set(opts.permissions) } : null)),
  };
  const mfa = {
    assertSessionAllowed: jest.fn(async () => {
      if (opts.mfaBlocked) throw new ForbiddenException({ message: 'x', code: 'mfa_enrolment_required' });
    }),
  };
  const guard = new PermissionGuard(new Reflector(), rbac as never, mfa as never);
  return { guard, rbac, mfa };
}

function ctxFor(handlerHost: object, method: string, authUser: unknown): ExecutionContext {
  const handler = (handlerHost as Record<string, () => void>)[method]!;
  return {
    getHandler: () => handler,
    getClass: () => handlerHost.constructor,
    switchToHttp: () => ({ getRequest: () => ({ authUser }) }),
  } as unknown as ExecutionContext;
}

class Ctl {
  @RequirePermission('members.manage') manage() {}
  @RequirePermission('projects.read', 'audits.run') both() {}
  undecorated() {}
  @AnyMember() anyone() {}
  @AnyMember() @AllowWithoutMfaEnrolment() exempt() {}
  @RequirePermission('projects.read') @AllowWithoutMfaEnrolment() readExempt() {}
}
const user = { orgId: ORG, userId: MEMBER, role: 'member', sessionId: 's' };

describe('PermissionGuard', () => {
  it('refuses a route that declares no permission (deny by default)', async () => {
    const { guard } = build({ permissions: ['members.manage'] });
    await expect(guard.canActivate(ctxFor(new Ctl(), 'undecorated', user))).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('401 without an authenticated user (SessionGuard did not run)', async () => {
    const { guard } = build({ permissions: ['members.manage'] });
    await expect(guard.canActivate(ctxFor(new Ctl(), 'manage', undefined))).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('allows when the caller holds the permission', async () => {
    const { guard } = build({ permissions: ['members.manage'] });
    await expect(guard.canActivate(ctxFor(new Ctl(), 'manage', user))).resolves.toBe(true);
  });
  it('requires EVERY listed permission', async () => {
    const { guard } = build({ permissions: ['projects.read'] });
    await expect(guard.canActivate(ctxFor(new Ctl(), 'both', user))).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('403 for a caller who is no longer a member (no membership row)', async () => {
    const { guard } = build({ permissions: null });
    await expect(guard.canActivate(ctxFor(new Ctl(), 'anyone', user))).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('@AnyMember admits any current member, but still needs a membership', async () => {
    const { guard } = build({ permissions: [] });
    await expect(guard.canActivate(ctxFor(new Ctl(), 'anyone', user))).resolves.toBe(true);
  });
  it('the error message never names the missing permission', async () => {
    const { guard } = build({ permissions: [] });
    await expect(guard.canActivate(ctxFor(new Ctl(), 'manage', user))).rejects.toThrow('Insufficient permission');
  });
  it('blocks with mfa_enrolment_required when the org rule blocks this member', async () => {
    const { guard, rbac } = build({ permissions: ['members.manage'], mfaBlocked: true });
    await expect(guard.canActivate(ctxFor(new Ctl(), 'manage', user))).rejects.toMatchObject({ response: { code: 'mfa_enrolment_required' } });
    expect(rbac.permissionsFor).not.toHaveBeenCalled();
  });
  it('an exempt route stays reachable for a blocked member (enrolment and /me must work)', async () => {
    const { guard, mfa } = build({ permissions: ['projects.read'], mfaBlocked: true });
    await expect(guard.canActivate(ctxFor(new Ctl(), 'exempt', user))).resolves.toBe(true);
    await expect(guard.canActivate(ctxFor(new Ctl(), 'readExempt', user))).resolves.toBe(true);
    expect(mfa.assertSessionAllowed).not.toHaveBeenCalled();
  });
  it('reads permissions fresh on every request (no caching)', async () => {
    const { guard, rbac } = build({ permissions: ['members.manage'] });
    await guard.canActivate(ctxFor(new Ctl(), 'manage', user));
    await guard.canActivate(ctxFor(new Ctl(), 'manage', user));
    expect(rbac.permissionsFor).toHaveBeenCalledTimes(2);
  });
});
