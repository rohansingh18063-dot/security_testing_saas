/**
 * Seam between AuthService and the organisation sign-in policy (Phase 7a: "SSO only" and "two-factor required").
 * The implementation is sso/MfaEnforcementService, provided under this token by the global LoginGateModule, so
 * AuthModule never imports SsoModule (SsoModule already imports AuthModule: no cycle).
 */
export const LOGIN_GATE = Symbol('LOGIN_GATE');

export type LoginGateResult =
  | { action: 'proceed'; graceEndsAt: Date | null }
  | { action: 'enrol_required'; enrolToken: string };

export interface LoginGate {
  /** Called ONLY after the password was verified. Throws 403 sso_required when the org enforces SSO. */
  afterPasswordVerified(userId: string, orgId: string): Promise<LoginGateResult>;
}
