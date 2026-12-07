import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CsrfGuard } from './csrf.guard';
import { SkipCsrf } from './skip-csrf.decorator';

class PlainController {
  handler(): void {}
}
class OptedOutController {
  @SkipCsrf()
  handler(): void {}
  other(): void {}
}
@SkipCsrf()
class OptedOutClass {
  handler(): void {}
}

function ctx(
  method: string,
  cookie?: string,
  header?: string | string[],
  target: { cls: new () => object; fn: string } = { cls: PlainController, fn: 'handler' },
) {
  const headers: Record<string, unknown> = {};
  if (cookie !== undefined) headers.cookie = cookie;
  if (header !== undefined) headers['x-csrf-token'] = header;
  return {
    switchToHttp: () => ({ getRequest: () => ({ method, headers }) }),
    getHandler: () => (target.cls.prototype as Record<string, () => void>)[target.fn],
    getClass: () => target.cls,
  } as unknown as ExecutionContext;
}

describe('CsrfGuard', () => {
  const guard = new CsrfGuard(new Reflector());
  const T = 'abcDEF123_-abcDEF123_-abcDEF123_-abcDEF1234';

  it.each(['GET', 'HEAD', 'OPTIONS'])('allows %s without a token', (m) => {
    expect(guard.canActivate(ctx(m))).toBe(true);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('accepts %s when cookie and header match', (m) => {
    expect(guard.canActivate(ctx(m, `audit_csrf=${T}`, T))).toBe(true);
  });

  it('rejects a POST with no cookie and no header', () => {
    expect(() => guard.canActivate(ctx('POST'))).toThrow(ForbiddenException);
  });

  it('rejects when the header is missing (cookie alone is what a cross-site form would send)', () => {
    expect(() => guard.canActivate(ctx('POST', `audit_csrf=${T}`))).toThrow(ForbiddenException);
  });

  it('rejects when the cookie is missing', () => {
    expect(() => guard.canActivate(ctx('POST', 'audit_session=x', T))).toThrow(ForbiddenException);
  });

  it('rejects a mismatch, including different lengths and a prefix of the real token', () => {
    expect(() => guard.canActivate(ctx('POST', `audit_csrf=${T}`, 'x'.repeat(43)))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx('POST', `audit_csrf=${T}`, T.slice(0, 10)))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx('POST', `audit_csrf=${T}`, `${T}extra`))).toThrow(ForbiddenException);
  });

  it('rejects an empty cookie matched by an empty header', () => {
    expect(() => guard.canActivate(ctx('POST', 'audit_csrf=', ''))).toThrow(ForbiddenException);
  });

  it('skips the check for a @SkipCsrf handler or class, but not for sibling handlers', () => {
    expect(guard.canActivate(ctx('POST', undefined, undefined, { cls: OptedOutController, fn: 'handler' }))).toBe(true);
    expect(guard.canActivate(ctx('POST', undefined, undefined, { cls: OptedOutClass, fn: 'handler' }))).toBe(true);
    expect(() => guard.canActivate(ctx('POST', undefined, undefined, { cls: OptedOutController, fn: 'other' }))).toThrow(
      ForbiddenException,
    );
  });

  it('finds the csrf cookie among other cookies', () => {
    expect(guard.canActivate(ctx('POST', `a=1; audit_csrf=${T}; b=2`, T))).toBe(true);
  });
});
