import { z } from 'zod';

/**
 * SSO (OIDC) and organisation-enforced MFA: wire contracts and the pure policy rules (Phase 7a).
 * Nothing here holds or returns a secret: the client secret is write-only (responses carry
 * `hasClientSecret`), tokens never appear in any DTO.
 */

export const OIDC_SCOPES = 'openid email profile';
/** Only asymmetric algorithms; 'none' and HMAC (HS*) are never accepted for ID tokens. */
export const ID_TOKEN_ALGS = ['RS256', 'ES256'] as const;
export type IdTokenAlg = (typeof ID_TOKEN_ALGS)[number];
/** Login state (state + nonce + PKCE verifier) lifetime. */
export const SSO_STATE_TTL_SECONDS = 600;
export const MFA_GRACE_DAYS_MAX = 30;

/** Lower-cased domain without a leading '@' or trailing dot. Returns null when it is not a plain DNS name. */
export function normalizeDomain(raw: string): string | null {
  const d = raw.trim().toLowerCase().replace(/^@/, '').replace(/\.$/, '');
  if (d.length < 3 || d.length > 253) return null;
  // Labels of letters/digits/hyphen, at least one dot, no wildcard, no IDN tricks (punycode is ASCII).
  if (!/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d)) return null;
  return d;
}

/** Domain part of an email, or null for anything that is not exactly one local part, one '@', one domain. */
export function emailDomain(email: string): string | null {
  const e = email.trim().toLowerCase();
  const parts = e.split('@');
  if (parts.length !== 2 || parts[0]!.length === 0 || parts[0]!.length > 64) return null;
  return normalizeDomain(parts[1]!);
}

/**
 * Exact-match domain allowlist. 'example.com' does NOT admit 'evil-example.com',
 * 'example.com.evil.io' or subdomains: a subdomain must be listed on its own. An empty list admits nobody.
 */
export function domainAllowed(email: string, allowed: readonly string[]): boolean {
  const d = emailDomain(email);
  if (!d) return false;
  return allowed.some((a) => normalizeDomain(a) === d);
}

export const SsoConfigInputSchema = z.object({
  /** https issuer URL exactly as the IdP publishes it (no trailing-slash normalisation). */
  issuer: z.string().url().max(300).refine((u) => u.startsWith('https://'), 'The issuer must use https'),
  clientId: z.string().trim().min(1).max(200),
  /** Write-only. Omit to keep the stored secret (allowed only when the issuer and client id are unchanged). */
  clientSecret: z.string().min(1).max(1000).optional(),
  allowedDomains: z
    .array(z.string())
    .min(1)
    .max(20)
    .transform((a, ctx) => {
      const out: string[] = [];
      for (const raw of a) {
        const d = normalizeDomain(raw);
        if (!d) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Not a valid domain name' });
          return z.NEVER;
        }
        if (!out.includes(d)) out.push(d);
      }
      return out;
    }),
  /** Create accounts on first sign-in (always as plain 'member'; never owner). */
  jitEnabled: z.boolean().default(true),
  /**
   * Trust the IdP's `amr` claim as proof of a second factor. Off by default: it is only as strong
   * as the IdP's configuration, which we cannot verify.
   */
  acceptIdpMfa: z.boolean().default(false),
  enabled: z.boolean().default(false),
});
export type SsoConfigInput = z.infer<typeof SsoConfigInputSchema>;

export type SsoConfigDto = {
  configured: boolean;
  enabled: boolean;
  issuer: string | null;
  clientId: string | null;
  hasClientSecret: boolean;
  allowedDomains: string[];
  jitEnabled: boolean;
  acceptIdpMfa: boolean;
  /** True when password sign-in is switched off for the whole organisation. */
  enforceSso: boolean;
  /** Set when an owner completed a real test sign-in through this configuration. Required before enforcing. */
  verifiedAt: string | null;
  /** Redirect URI to register at the IdP. */
  redirectUri: string;
  updatedAt: string | null;
};

export const SsoEnforceRequestSchema = z.object({ enforce: z.boolean() });
export type SsoEnforceRequest = z.infer<typeof SsoEnforceRequestSchema>;

/** GET /v1/auth/sso/start?org=<slug>&returnTo=/path */
export const SsoStartQuerySchema = z.object({
  org: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
  returnTo: z.string().max(200).optional(),
});
export type SsoStartQuery = z.infer<typeof SsoStartQuerySchema>;

/** Same-site relative path only. Anything else (absolute URL, '//host', backslash tricks) becomes '/'. */
export function safeReturnTo(raw: string | undefined | null): string {
  if (!raw) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || /[\u0000-\u001f]/.test(raw)) return '/';
  return raw.slice(0, 200);
}

/**
 * Every way the SSO callback can fail. The browser only ever receives the code, never the IdP's text.
 * `message` is the plain-language sentence the login page shows for each.
 */
export const SSO_FAILURES = {
  sso_not_available: 'Single sign-on is not set up for this organisation.',
  state_invalid: 'This sign-in link has expired or was already used. Please start again.',
  idp_error: 'Your identity provider refused or cancelled the sign-in.',
  token_exchange_failed: 'We could not complete the sign-in with your identity provider.',
  id_token_invalid: 'The identity provider response could not be verified.',
  nonce_mismatch: 'The identity provider response did not match this sign-in attempt.',
  email_missing: 'Your identity provider did not share an email address.',
  email_not_verified: 'Your identity provider has not verified your email address.',
  domain_not_allowed: 'Your email domain is not allowed for this organisation.',
  jit_disabled: 'Your account does not exist yet. Ask an owner to invite you.',
  account_exists_elsewhere: 'This email already has an account that does not belong to this organisation.',
  user_disabled: 'This account is disabled.',
  verify_user_mismatch: 'The test sign-in must be done with your own account.',
  rate_limited: 'Too many sign-in attempts. Try again in a few minutes.',
  discovery_failed: 'We could not read the identity provider configuration.',
  server_error: 'Something went wrong. Please try again.',
} as const;
export type SsoFailureCode = keyof typeof SSO_FAILURES;

// ---------------------------------------------------------------- MFA policy

export const MfaPolicyInputSchema = z.object({
  required: z.boolean(),
  /** Days members without two-factor may still sign in after the rule is switched on. 0 = block at once. */
  graceDays: z.number().int().min(0).max(MFA_GRACE_DAYS_MAX),
});
export type MfaPolicyInput = z.infer<typeof MfaPolicyInputSchema>;

export type MfaPolicyDto = {
  required: boolean;
  graceDays: number;
  enforcedSince: string | null;
  graceEndsAt: string | null;
  /** The caller's own state, so the banner can say "turn it on within N days". */
  you: { mfaEnabled: boolean; status: MfaPolicyOutcome };
};

export type MfaPolicyOutcome = 'not_required' | 'satisfied' | 'in_grace' | 'blocked';

/** What happens at sign-in once the org policy is known. */
export type LoginMfaDecision = 'allow' | 'allow_in_grace' | 'challenge' | 'enrol_required';

/**
 * Pure policy decision shared by the password path and the SSO path.
 *  - Member already has two-factor: ask for it (unless the IdP vouched for one and the org trusts that).
 *  - Org does not require it: allow.
 *  - Org requires it and member has none: allow only inside the grace window, otherwise the member must
 *    enrol before any session exists.
 * `now` and `graceEndsAt` are epoch milliseconds; a null graceEndsAt with `required` means no grace.
 */
export function decideLoginMfa(input: {
  required: boolean;
  userMfaEnabled: boolean;
  graceEndsAt: number | null;
  idpMfaAccepted: boolean;
  now: number;
}): LoginMfaDecision {
  const { required, userMfaEnabled, graceEndsAt, idpMfaAccepted, now } = input;
  if (userMfaEnabled) return idpMfaAccepted ? 'allow' : 'challenge';
  if (!required) return 'allow';
  if (idpMfaAccepted) return 'allow';
  if (graceEndsAt !== null && now < graceEndsAt) return 'allow_in_grace';
  return 'enrol_required';
}

/** Status of an already-signed-in session against the policy (used on every guarded request). */
export function sessionMfaOutcome(input: {
  required: boolean;
  userMfaEnabled: boolean;
  graceEndsAt: number | null;
  now: number;
}): MfaPolicyOutcome {
  if (!input.required) return 'not_required';
  if (input.userMfaEnabled) return 'satisfied';
  if (input.graceEndsAt !== null && input.now < input.graceEndsAt) return 'in_grace';
  return 'blocked';
}

/** `amr` values that mean a second factor was used (RFC 8176). Only consulted when the org opted in. */
const AMR_MFA = new Set(['mfa', 'otp', 'hwk', 'swk', 'fpt', 'face', 'iris', 'retina', 'vbm', 'sc']);
export function amrShowsMfa(amr: unknown): boolean {
  if (!Array.isArray(amr)) return false;
  const vals = amr.filter((v): v is string => typeof v === 'string').map((v) => v.toLowerCase());
  // 'pwd'/'pin'/'kba' are knowledge factors and are not in AMR_MFA, so a password-only login never counts.
  return vals.includes('mfa') || vals.filter((v) => AMR_MFA.has(v)).length > 0;
}

// ---------------------------------------------------------------- enrolment-before-session

export const MfaEnrolStartRequestSchema = z.object({ enrolToken: z.string().min(20).max(2048) });
export const MfaEnrolVerifyRequestSchema = z.object({
  enrolToken: z.string().min(20).max(2048),
  code: z.string().regex(/^[0-9]{6}$/),
});
export type MfaEnrolStartRequest = z.infer<typeof MfaEnrolStartRequestSchema>;
export type MfaEnrolVerifyRequest = z.infer<typeof MfaEnrolVerifyRequestSchema>;

/** Returned by POST /auth/login (integrator adds the branch) when sign-in needs enrolment first. */
export type MfaEnrolmentRequiredResponse = { status: 'mfa_enrolment_required'; enrolToken: string };
