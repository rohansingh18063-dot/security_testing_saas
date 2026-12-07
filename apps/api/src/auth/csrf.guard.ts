import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { CSRF_COOKIE, CSRF_HEADER } from './auth.types';
import { parseCookies } from './cookies';
import { SKIP_CSRF_KEY } from './skip-csrf.decorator';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Double-submit-cookie CSRF check. Registered globally by AuthModule (APP_GUARD) so every
 * non-GET route is covered by default. The 'audit_csrf' cookie (readable by our web app's JS)
 * must equal the 'x-csrf-token' header. A cross-site attacker can make the browser send the
 * cookie but cannot read it to set the header.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(req.method.toUpperCase())) return true;

    // Opt-out for token-authenticated machine routes (see @SkipCsrf); handler or class level.
    const skip = this.reflector.getAllAndOverride<boolean | undefined>(SKIP_CSRF_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip === true) return true;

    const cookie = parseCookies(req.headers.cookie)[CSRF_COOKIE];
    const rawHeader = req.headers[CSRF_HEADER];
    const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (!cookie || !header || !safeEqual(cookie, header)) {
      throw new ForbiddenException('CSRF token missing or invalid');
    }
    return true;
  }
}

/** Compares SHA-256 digests so lengths are equal and timingSafeEqual cannot throw or leak length. */
function safeEqual(a: string, b: string): boolean {
  const da = createHash('sha256').update(a).digest();
  const db = createHash('sha256').update(b).digest();
  return timingSafeEqual(da, db);
}
