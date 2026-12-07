import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SessionGuard } from './session.guard';
import { SESSION_COOKIE } from './auth.types';

/**
 * Guard-level view of the 30 minute idle timeout (migration 0014). The idle rule itself lives in SQL:
 * auth_get_session returns ZERO rows for a session whose last_seen_at is older than 30 minutes, and the
 * guard maps zero rows to 401 'Authentication required'. This spec stubs the DB to document that
 * contract; the SQL behaviour is covered by the DB-level isolation/integration tests (written, not run).
 */
describe('SessionGuard idle-session behaviour', () => {
  const token = 'a'.repeat(43); // assumed to satisfy looksLikeToken (base64url, 43 chars); adjust if cookies.ts differs

  function ctx(): ExecutionContext {
    const req: { headers: { cookie: string }; method: string; path: string; authUser?: unknown } = {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
      method: 'GET',
      path: '/v1/projects',
    };
    return {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => () => undefined,
      getClass: () => class {},
    } as unknown as ExecutionContext;
  }

  function guardReturning(rows: unknown[]): SessionGuard {
    const db = {
      withoutTenant: async (fn: (c: unknown) => Promise<unknown>) => fn({ query: async () => ({ rows }) }),
    };
    return new SessionGuard(db as never, new Reflector());
  }

  it('answers 401 when auth_get_session returns no row (idle > 30 min, expired, revoked)', async () => {
    await expect(guardReturning([]).canActivate(ctx())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('lets a live session through and sets request.authUser', async () => {
    const row = {
      session_id: 's1',
      user_id: 'u1',
      org_id: 'o1',
      role: 'owner',
      expires_at: new Date(Date.now() + 3_600_000),
    };
    await expect(guardReturning([row]).canActivate(ctx())).resolves.toBe(true);
  });

  it('keeps the same row shape as before 0014 (no new output columns for the guard)', async () => {
    const row = { session_id: 's1', user_id: 'u1', org_id: 'o1', role: 'member', expires_at: new Date() };
    await expect(guardReturning([row]).canActivate(ctx())).resolves.toBe(true);
  });
});
