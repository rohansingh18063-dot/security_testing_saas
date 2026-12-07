import type { Request } from 'express';

export type AuthRole = 'owner' | 'member';

/** The authenticated principal attached to the request by SessionGuard. */
export type AuthUser = {
  userId: string;
  orgId: string;
  role: AuthRole;
  sessionId: string;
};

/** Express request after SessionGuard has run. */
export type AuthenticatedRequest = Request & {
  authUser?: AuthUser;
  /** Set by SessionGuard once the org two-factor policy was evaluated and allowed this request. */
  mfaChecked?: boolean;
  /** Set by SessionGuard when the route declares @RequirePermission: the caller's live effective permissions. */
  authPermissions?: ReadonlySet<string>;
};

export const SESSION_COOKIE = 'audit_session';
export const CSRF_COOKIE = 'audit_csrf';
export const CSRF_HEADER = 'x-csrf-token';
