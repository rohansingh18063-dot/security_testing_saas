import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash, randomBytes } from 'node:crypto';
import { AllowWithoutMfaEnrolment, RequirePermission } from './permission-metadata';
import { SessionGuard } from './session.guard';

const token = () => randomBytes(32).toString('base64url');
const NOW = Date.UTC(2026, 5, 1);

class Legacy {
  list() {}
  @RequirePermission('findings.triage')
  write() {}
  @RequirePermission('policy.manage')
  ownerOnly() {}
  @AllowWithoutMfaEnrolment()
  enrol() {}
}

function ctx(handler: keyof Legacy, cookie?: string, method = 'GET', path = '/v1/projects') {
  const req: Record<string, unknown> = { headers: cookie ? { cookie } : {}, method, path };
  const context = {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => Legacy.prototype[handler],
    getClass: () => Legacy,
  } as unknown as ExecutionContext;
  return { req, context };
}

type Opts = {
  session?: Record<string, unknown>[];
  policy?: Record<string, unknown>[];
  member?: Record<string, unknown>[];
};
const SESSION = { session_id: 's1', user_id: 'u1', org_id: 'o1', role: 'member', expires_at: new Date() };
const OPEN_POLICY = { mfa_required: false, grace_ends_at: null, mfa_enabled: false };
const BLOCKED = { mfa_required: true, grace_ends_at: new Date(NOW - 1000), mfa_enabled: false };

function makeGuard(o: Opts) {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('auth_get_session')) return { rows: o.session ?? [] };
    if (sql.includes('auth_login_policy')) return { rows: o.policy ?? [OPEN_POLICY] };
    return { rows: o.member ?? [{ role: 'member', custom_permissions: null }] };
  });
  const run = async (fn: (c: { query: typeof query }) => unknown) => fn({ query });
  const db = { withoutTenant: jest.fn(run), withTenant: jest.fn((_t: unknown, fn: never) => run(fn)) };
  const guard = new SessionGuard(db as never, new Reflector());
  guard.now = () => NOW;
  return { guard, query, db };
}

describe('SessionGuard', () => {
  it('rejects with 401 and skips the database when the cookie is missing', async () => {
    const { guard, db } = makeGuard({});
    await expect(guard.canActivate(ctx('list').context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(db.withoutTenant).not.toHaveBeenCalled();
  });

  it('rejects a malformed token without querying the database', async () => {
    const { guard, db } = makeGuard({});
    await expect(guard.canActivate(ctx('list', 'audit_session=not-a-real-token').context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(db.withoutTenant).not.toHaveBeenCalled();
  });

  it('rejects with 401 when no live session row exists (expired, revoked or unknown)', async () => {
    const { guard } = makeGuard({ session: [] });
    await expect(guard.canActivate(ctx('list', `audit_session=${token()}`).context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('looks the session up by SHA-256 of the token, never the raw token', async () => {
    const t = token();
    const { guard, query } = makeGuard({ session: [] });
    await guard.canActivate(ctx('list', `audit_session=${t}`).context).catch(() => undefined);
    const params = (query.mock.calls[0] as unknown as [string, unknown[]])[1];
    expect((params[0] as Buffer).equals(createHash('sha256').update(t).digest())).toBe(true);
    expect(params).not.toContain(t);
  });

  it('attaches AuthUser to the request on success', async () => {
    const { guard } = makeGuard({ session: [SESSION] });
    const { req, context } = ctx('list', `theme=dark; audit_session=${token()}`);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.authUser).toEqual({ userId: 'u1', orgId: 'o1', role: 'member', sessionId: 's1' });
  });

  it('rejects an unexpected role value from the database', async () => {
    const { guard } = makeGuard({ session: [{ ...SESSION, role: 'admin' }] });
    await expect(guard.canActivate(ctx('list', `audit_session=${token()}`).context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  describe('org-enforced two-factor on legacy routes', () => {
    const cookie = () => `audit_session=${token()}`;

    it('refuses an un-enrolled member after grace with 403 mfa_enrolment_required', async () => {
      const { guard } = makeGuard({ session: [SESSION], policy: [BLOCKED] });
      const err = await guard.canActivate(ctx('list', cookie()).context).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).getResponse()).toMatchObject({ code: 'mfa_enrolment_required' });
    });

    it('also refuses write routes and permission routes (MFA is checked before permissions)', async () => {
      const { guard, db } = makeGuard({ session: [SESSION], policy: [BLOCKED] });
      await expect(guard.canActivate(ctx('write', cookie(), 'POST').context)).rejects.toMatchObject({
        response: { code: 'mfa_enrolment_required' },
      });
      expect(db.withTenant).not.toHaveBeenCalled();
    });

    it('keeps enrolment routes (and GET /me) reachable for a blocked member', async () => {
      const { guard } = makeGuard({ session: [SESSION], policy: [BLOCKED] });
      await expect(guard.canActivate(ctx('enrol', cookie(), 'POST').context)).resolves.toBe(true);
      await expect(guard.canActivate(ctx('list', cookie(), 'GET', '/v1/me').context)).resolves.toBe(true);
      await expect(guard.canActivate(ctx('list', cookie(), 'POST', '/v1/me').context)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('lets a member through while the grace period is still running, or once enrolled', async () => {
      const grace = { mfa_required: true, grace_ends_at: new Date(NOW + 60_000), mfa_enabled: false };
      const enrolled = { mfa_required: true, grace_ends_at: new Date(NOW - 1000), mfa_enabled: true };
      for (const policy of [grace, enrolled]) {
        const { guard } = makeGuard({ session: [SESSION], policy: [policy] });
        await expect(guard.canActivate(ctx('list', cookie()).context)).resolves.toBe(true);
      }
    });

    it('is unchanged for an org without enforcement', async () => {
      const { guard } = makeGuard({ session: [SESSION], policy: [OPEN_POLICY] });
      await expect(guard.canActivate(ctx('list', cookie()).context)).resolves.toBe(true);
    });

    it('fails closed when the member has no policy row', async () => {
      const { guard } = makeGuard({ session: [SESSION], policy: [] });
      await expect(guard.canActivate(ctx('list', cookie()).context)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('@RequirePermission on legacy routes (default role mapping)', () => {
    const cookie = () => `audit_session=${token()}`;

    it('plain member: default permissions pass, owner-only ones are refused', async () => {
      const { guard } = makeGuard({ session: [SESSION] });
      await expect(guard.canActivate(ctx('write', cookie(), 'POST').context)).resolves.toBe(true);
      await expect(guard.canActivate(ctx('ownerOnly', cookie(), 'PUT').context)).rejects.toThrow('Insufficient permission');
    });

    it('owner passes everything', async () => {
      const { guard } = makeGuard({
        session: [{ ...SESSION, role: 'owner' }],
        member: [{ role: 'owner', custom_permissions: null }],
      });
      await expect(guard.canActivate(ctx('write', cookie(), 'POST').context)).resolves.toBe(true);
      await expect(guard.canActivate(ctx('ownerOnly', cookie(), 'PUT').context)).resolves.toBe(true);
    });

    it('a narrow custom role (viewer) is now restricted on legacy routes', async () => {
      const { guard } = makeGuard({
        session: [SESSION],
        member: [{ role: 'member', custom_permissions: ['findings.read'] }],
      });
      await expect(guard.canActivate(ctx('write', cookie(), 'POST').context)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(guard.canActivate(ctx('list', cookie()).context)).resolves.toBe(true);
    });

    it('a removed member (no membership row) is refused', async () => {
      const { guard } = makeGuard({ session: [SESSION], member: [] });
      await expect(guard.canActivate(ctx('write', cookie(), 'POST').context)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('does not read permissions for routes that declare none', async () => {
      const { guard, db } = makeGuard({ session: [SESSION] });
      await guard.canActivate(ctx('list', cookie()).context);
      expect(db.withTenant).not.toHaveBeenCalled();
    });
  });
});
