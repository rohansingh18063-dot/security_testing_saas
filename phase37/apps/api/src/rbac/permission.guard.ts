import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PermissionId } from '@audit/shared';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { MfaEnforcementService } from '../sso/mfa-enforcement.service';
import { RbacService } from './rbac.service';

export const PERMISSIONS_KEY = 'audit:permissions';
export const MFA_EXEMPT_KEY = 'audit:mfa-exempt';
export const ANY_MEMBER_KEY = 'audit:any-member';

/**
 * Explicit opt-in for a route any CURRENT member of the org may call (no specific permission), e.g. "what can I do".
 * It is a deliberate marker, so a route with no decorator at all is still refused.
 */
export const AnyMember = () => SetMetadata(ANY_MEMBER_KEY, true);

/** The caller must hold EVERY listed permission. Enforced by PermissionGuard (after SessionGuard). */
export const RequirePermission = (...perms: PermissionId[]) => SetMetadata(PERMISSIONS_KEY, perms);

/**
 * Marks a route that must stay reachable while the org's two-factor rule blocks the member (enrolment
 * endpoints, /me, logout). Everything else behind PermissionGuard answers 403 'mfa_enrolment_required'.
 */
export const AllowWithoutMfaEnrolment = () => SetMetadata(MFA_EXEMPT_KEY, true);

/**
 * Deny-by-default permission check. Use as `@UseGuards(SessionGuard, PermissionGuard)`: SessionGuard must
 * run first (needs request.authUser). A handler or class with NO @RequirePermission is refused (403),
 * not allowed: forgetting the decorator must never open a route.
 *
 * Two checks per request, both from the live database state (no caching, so a role change or a newly
 * required two-factor rule applies on the very next request):
 *  1. the org's two-factor policy (grace expired and the member has none => 403 mfa_enrolment_required);
 *  2. the permission set of the caller's membership.
 * Failure bodies never say which permission is missing beyond the generic message.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rbac: RbacService,
    private readonly mfa: MfaEnforcementService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const required = this.reflector.getAllAndOverride<PermissionId[] | undefined>(PERMISSIONS_KEY, targets);
    const anyMember = this.reflector.getAllAndOverride<boolean | undefined>(ANY_MEMBER_KEY, targets) === true;
    if (!anyMember && (!required || required.length === 0)) throw new ForbiddenException('Insufficient permission');

    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().authUser;
    if (!user) throw new UnauthorizedException('Authentication required');

    const exempt = this.reflector.getAllAndOverride<boolean | undefined>(MFA_EXEMPT_KEY, targets) === true;
    if (!exempt) await this.mfa.assertSessionAllowed(user);

    const eff = await this.rbac.permissionsFor(user);
    if (!eff) throw new ForbiddenException('Insufficient permission');
    for (const p of required ?? []) {
      if (!eff.permissions.has(p)) throw new ForbiddenException('Insufficient permission');
    }
    return true;
  }
}
