import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { STAFF_ROLES_KEY, StaffTokenGuard, parseStaffTokens } from './staff-token.guard';

// Obviously fake tokens, 40+ chars.
const TOKEN_A = 'FAKE-staff-token-alice-0123456789-abcdefghij';
const TOKEN_B = 'FAKE-staff-token-bob-0123456789-abcdefghijkl';
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const ENV = `alice:${sha(TOKEN_A)}:support+status,bob:${sha(TOKEN_B)}:compliance`;

function ctx(headers: Record<string, string>, roles: string[] | undefined) {
  const req: { headers: Record<string, string>; staff?: unknown } = { headers };
  const handler = () => undefined;
  if (roles) Reflect.defineMetadata(STAFF_ROLES_KEY, roles, handler);
  const context = {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => handler,
    getClass: () => class {},
  } as unknown as ExecutionContext;
  return { context, req };
}

describe('StaffTokenGuard', () => {
  const guard = new StaffTokenGuard(new Reflector());
  beforeEach(() => {
    process.env.STAFF_API_TOKENS = ENV;
  });
  afterAll(() => {
    delete process.env.STAFF_API_TOKENS;
  });

  it('accepts a valid token with a permitted role and attaches the principal', () => {
    const { context, req } = ctx({ 'x-staff-token': TOKEN_A }, ['support']);
    expect(guard.canActivate(context)).toBe(true);
    expect(req.staff).toEqual({ id: 'alice', roles: ['support', 'status'] });
  });

  it('rejects a valid token that lacks the route role (403)', () => {
    const { context } = ctx({ 'x-staff-token': TOKEN_B }, ['support']);
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('rejects missing, short and unknown tokens (401)', () => {
    expect(() => guard.canActivate(ctx({}, ['support']).context)).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(ctx({ 'x-staff-token': 'short' }, ['support']).context)).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(ctx({ 'x-staff-token': 'x'.repeat(48) }, ['support']).context)).toThrow(UnauthorizedException);
  });

  it('fails closed when the env is empty or malformed', () => {
    process.env.STAFF_API_TOKENS = '';
    expect(() => guard.canActivate(ctx({ 'x-staff-token': TOKEN_A }, ['support']).context)).toThrow(UnauthorizedException);
    process.env.STAFF_API_TOKENS = 'alice:nothex:support';
    expect(() => guard.canActivate(ctx({ 'x-staff-token': TOKEN_A }, ['support']).context)).toThrow(UnauthorizedException);
  });

  it('refuses a route that declares no staff role (deny by default)', () => {
    const { context } = ctx({ 'x-staff-token': TOKEN_A }, undefined);
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('parseStaffTokens skips entries with unknown roles or bad hashes', () => {
    expect(parseStaffTokens(`a:${sha('x')}:admin,b:${sha('y')}:support,c:zz:support`).map((e) => e.id)).toEqual(['b']);
  });
});
