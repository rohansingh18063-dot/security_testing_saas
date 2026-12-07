import { SetMetadata } from '@nestjs/common';
import type { PermissionId } from '@audit/shared';

export const PERMISSIONS_KEY = 'audit:permissions';
export const MFA_EXEMPT_KEY = 'audit:mfa-exempt';
export const ANY_MEMBER_KEY = 'audit:any-member';

/**
 * Explicit opt-in for a route any CURRENT member of the org may call (no specific permission), e.g. "what can I do".
 * It is a deliberate marker, so a route with no decorator at all is still refused by PermissionGuard.
 */
export const AnyMember = () => SetMetadata(ANY_MEMBER_KEY, true);

/**
 * The caller must hold EVERY listed permission. Enforced by SessionGuard itself (so legacy controllers that only
 * use @UseGuards(SessionGuard) are covered) and again by PermissionGuard on routes that use it.
 */
export const RequirePermission = (...perms: PermissionId[]) => SetMetadata(PERMISSIONS_KEY, perms);

/**
 * Marks a route that must stay reachable while the org's two-factor rule blocks the member (enrolment
 * endpoints, /me, logout). Every other session route answers 403 'mfa_enrolment_required'.
 */
export const AllowWithoutMfaEnrolment = () => SetMetadata(MFA_EXEMPT_KEY, true);
