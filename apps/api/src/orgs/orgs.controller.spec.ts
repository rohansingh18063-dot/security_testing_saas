import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { SessionGuard } from '../auth';
import { OrgsController } from './orgs.controller';
import { OrgsService } from './orgs.service';

const user = { userId: 'u1', orgId: 'o1', role: 'member' as const, sessionId: 's1' };

describe('OrgsController', () => {
  const orgs = {
    getMe: jest.fn(async () => ({ user: { id: 'u1', email: 'a@example.test' }, org: { id: 'o1', name: 'Acme' }, role: 'member' })),
    getOrg: jest.fn(async () => ({
      id: 'o1',
      name: 'Acme',
      members: [{ userId: 'u1', email: 'a@example.test', role: 'owner' }],
    })),
  };

  // Replace SessionGuard with a stub that rejects when the request has no session user.
  const guard = {
    canActivate: (ctx: ExecutionContext) => {
      const req = ctx.switchToHttp().getRequest();
      if (!req.user) throw new UnauthorizedException();
      return true;
    },
  };

  async function build() {
    const ref = await Test.createTestingModule({
      controllers: [OrgsController],
      providers: [{ provide: OrgsService, useValue: orgs }],
    })
      .overrideGuard(SessionGuard)
      .useValue(guard)
      .compile();
    return ref.get(OrgsController);
  }

  it('GET me and GET org delegate to the service with the AuthUser (any role)', async () => {
    const c = await build();
    await c.me(user);
    await c.org(user);
    expect(orgs.getMe).toHaveBeenCalledWith(user);
    expect(orgs.getOrg).toHaveBeenCalledWith(user);
  });

  it('is protected by SessionGuard and returns 401 without a session', async () => {
    const guards = Reflect.getMetadata('__guards__', OrgsController) as unknown[];
    expect(guards).toContain(SessionGuard);
    const ctx = { switchToHttp: () => ({ getRequest: () => ({}) }) } as unknown as ExecutionContext;
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });
});
