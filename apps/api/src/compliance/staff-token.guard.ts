import { CanActivate, ExecutionContext, Injectable, SetMetadata, UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

/**
 * Authentication for the small staff-only surface of this phase (status posting, compliance evidence, support
 * access). Staff are NOT customer users: no session, no cookie, no CSRF (routes use @SkipCsrf). A staff caller sends
 * `x-staff-token: <random token>`.
 *
 * Configuration (env STAFF_API_TOKENS): comma-separated entries `label:sha256hex:role+role`, e.g.
 *   alice:<64 hex chars>:support+status,bob:<64 hex chars>:compliance
 * Only the SHA-256 of each token is configured, so the env value alone cannot be replayed. Tokens must be random
 * (>= 32 bytes) so a fast hash is sufficient. Empty or missing env = nobody can call: fail closed.
 *
 * Network note: /v1/staff/* must also be blocked at the reverse proxy for public traffic (defence in depth).
 */
export type StaffRole = 'support' | 'status' | 'compliance';
const ALL_ROLES: readonly StaffRole[] = ['support', 'status', 'compliance'];
export const STAFF_ROLES_KEY = 'audit:staff-roles';

/** Restricts a staff route to the listed roles. A route without it is refused (deny by default). */
export const StaffRoles = (...roles: StaffRole[]) => SetMetadata(STAFF_ROLES_KEY, roles);

export type StaffPrincipal = { id: string; roles: StaffRole[] };
export type StaffRequest = Request & { staff?: StaffPrincipal };

type Entry = { id: string; hash: Buffer; roles: StaffRole[] };

/** Parses STAFF_API_TOKENS. Malformed entries are skipped (never half-trusted). Exported for tests. */
export function parseStaffTokens(raw: string | undefined): Entry[] {
  const out: Entry[] = [];
  for (const part of (raw ?? '').split(',')) {
    const [id, hex, roleStr] = part.trim().split(':');
    if (!id || !/^[A-Za-z0-9_.@-]{1,64}$/.test(id) || !hex || !/^[0-9a-f]{64}$/i.test(hex) || !roleStr) continue;
    const roles = roleStr.split('+').filter((r): r is StaffRole => (ALL_ROLES as readonly string[]).includes(r));
    if (roles.length === 0) continue;
    out.push({ id, hash: Buffer.from(hex, 'hex'), roles });
  }
  return out;
}

@Injectable()
export class StaffTokenGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<StaffRequest>();
    const required = this.reflector.getAllAndOverride<StaffRole[] | undefined>(STAFF_ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    // Misconfiguration (no @StaffRoles on a staff route) must not become "any staff may call".
    if (!required || required.length === 0) throw new ForbiddenException('Route has no staff role');

    const header = req.headers['x-staff-token'];
    const token = typeof header === 'string' ? header : '';
    if (token.length < 32 || token.length > 256) throw new UnauthorizedException('Staff authentication required');

    const presented = createHash('sha256').update(token, 'utf8').digest();
    let match: Entry | undefined;
    // Compare against every entry (no early exit) so timing does not reveal which entry matched.
    for (const e of parseStaffTokens(process.env.STAFF_API_TOKENS)) {
      if (timingSafeEqual(presented, e.hash) && !match) match = e;
    }
    if (!match) throw new UnauthorizedException('Staff authentication required');
    if (!required.some((r) => match!.roles.includes(r))) throw new ForbiddenException('Insufficient staff role');
    req.staff = { id: match.id, roles: match.roles };
    return true;
  }
}

/** The authenticated staff principal; throws if the guard did not run (fail closed). */
export function staffOf(req: StaffRequest): StaffPrincipal {
  if (!req.staff) throw new Error('StaffTokenGuard did not run');
  return req.staff;
}
