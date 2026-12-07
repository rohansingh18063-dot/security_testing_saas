import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { effectivePermissions, sessionMfaOutcome } from '@audit/shared';
import type { PermissionId } from '@audit/shared';
import { DbService } from '../db/db.service';
import { AuthenticatedRequest, AuthRole, AuthUser, SESSION_COOKIE } from './auth.types';
import { hashToken, looksLikeToken, parseCookies } from './cookies';
import { MFA_EXEMPT_KEY, PERMISSIONS_KEY } from './permission-metadata';

/** Stable machine code of the 403 body; identical to MFA_ENROLMENT_REQUIRED in the sso module. */
export const SESSION_MFA_ENROLMENT_REQUIRED = 'mfa_enrolment_required';

/** `GET /me` ("who am I") has no decorator of its own (its controller is outside the auth module): exempt by path. */
const ME_PATH = /^\/(?:v1\/)?me\/?$/;

/**
 * Authenticates a request from the 'audit_session' cookie, then applies the two org-level rules to EVERY
 * session route (legacy and new):
 *  1. the org's two-factor policy: grace expired and the member has no two-factor => 403 mfa_enrolment_required,
 *     except routes marked @AllowWithoutMfaEnrolment (enrol, status) and GET /me. Logout does not use this guard.
 *  2. @RequirePermission(...) when the route declares it: the caller's LIVE permission set (owner = all,
 *     member = default set or the single custom role) must contain every listed permission, else 403.
 * Only the SHA-256 of the token is sent to the database (auth_get_session), which returns a row
 * only for non-expired, non-revoked sessions. On success request.authUser is set.
 * Failures use the standard 401/403 shapes (rendered by the global exception filter).
 * An org that does not enforce two-factor and a route with no @RequirePermission behave exactly as before,
 * apart from one extra read of the membership policy row.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  /** Clock seam for tests. */
  now: () => number = () => Date.now();

  constructor(
    private readonly db: DbService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    // Reject malformed tokens without touching the database.
    if (!looksLikeToken(token)) throw new UnauthorizedException('Authentication required');

    const rows = await this.db.withoutTenant(async (client) => {
      const res = await client.query<{
        session_id: string;
        user_id: string;
        org_id: string;
        role: string;
        expires_at: Date;
      }>('select * from auth_get_session($1::bytea)', [hashToken(token)]);
      return res.rows;
    });

    const row = rows[0];
    if (!row || (row.role !== 'owner' && row.role !== 'member')) {
      throw new UnauthorizedException('Authentication required');
    }
    const user: AuthUser = {
      userId: row.user_id,
      orgId: row.org_id,
      role: row.role as AuthRole,
      sessionId: row.session_id,
    };
    req.authUser = user;

    const targets = [context.getHandler(), context.getClass()];
    const exempt =
      this.reflector.getAllAndOverride<boolean | undefined>(MFA_EXEMPT_KEY, targets) === true ||
      (req.method === 'GET' && ME_PATH.test(req.path ?? ''));
    if (!exempt) {
      await this.assertMfa(user);
      req.mfaChecked = true;
    }

    const required = this.reflector.getAllAndOverride<PermissionId[] | undefined>(PERMISSIONS_KEY, targets);
    if (required && required.length > 0) {
      const perms = await this.loadPermissions(user);
      if (!perms) throw new ForbiddenException('Insufficient permission');
      for (const p of required) if (!perms.has(p)) throw new ForbiddenException('Insufficient permission');
      req.authPermissions = perms;
    }
    return true;
  }

  private async assertMfa(user: AuthUser): Promise<void> {
    const row = await this.db.withoutTenant(async (client) => {
      const res = await client.query<{
        mfa_required: boolean;
        grace_ends_at: Date | null;
        mfa_enabled: boolean;
      }>('SELECT * FROM auth_login_policy($1::uuid, $2::uuid)', [user.userId, user.orgId]);
      return res.rows[0];
    });
    // No row = not a member / disabled user: fail closed (same answer as PermissionGuard).
    if (!row) throw new ForbiddenException('Insufficient permission');
    const outcome = sessionMfaOutcome({
      required: row.mfa_required,
      userMfaEnabled: row.mfa_enabled,
      graceEndsAt: row.grace_ends_at ? row.grace_ends_at.getTime() : null,
      now: this.now(),
    });
    if (outcome === 'blocked') {
      throw new ForbiddenException({
        message: 'Your organisation requires two-factor authentication. Turn it on to continue.',
        code: SESSION_MFA_ENROLMENT_REQUIRED,
      });
    }
  }

  /** Same query and rule as RbacService.permissionsFor (live, uncached). null = no membership row. */
  private async loadPermissions(user: AuthUser): Promise<ReadonlySet<PermissionId> | null> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<{ role: AuthRole; custom_permissions: string[] | null }>(
        `SELECT m.role, r.permissions AS custom_permissions
           FROM org_members m
           LEFT JOIN org_roles r ON r.id = m.custom_role_id AND r.org_id = m.org_id
          WHERE m.org_id = $1::uuid AND m.user_id = $2::uuid`,
        [user.orgId, user.userId],
      );
      const m = res.rows[0];
      return m ? effectivePermissions(m.role, m.custom_permissions) : null;
    });
  }
}
