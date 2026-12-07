import type { SsoFailureCode } from '@audit/shared';

/**
 * A callback/login failure with a stable code from SSO_FAILURES. `detail` is for server logs ONLY
 * (never sent to the browser, never contains a token, secret, code or any IdP-supplied free text).
 */
export class SsoError extends Error {
  constructor(
    public readonly code: SsoFailureCode,
    public readonly detail?: string,
  ) {
    super(`sso:${code}${detail ? `:${detail}` : ''}`);
  }
}
