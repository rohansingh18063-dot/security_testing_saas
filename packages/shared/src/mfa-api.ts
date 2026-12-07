import { z } from 'zod';

/** GET /v1/auth/mfa/status */
export const MfaStatusResponseSchema = z.object({ enabled: z.boolean() });
export type MfaStatusResponse = z.infer<typeof MfaStatusResponseSchema>;

/** POST /v1/auth/mfa/enroll/start: the secret is shown once so the user can add it to an authenticator app. */
export const MfaEnrollStartResponseSchema = z.object({
  otpauthUri: z.string().startsWith('otpauth://totp/'),
  secretBase32: z.string().min(16),
});
export type MfaEnrollStartResponse = z.infer<typeof MfaEnrollStartResponseSchema>;

/** A 6-digit authenticator code. Used for enroll/verify, recovery/regenerate and disable. */
export const MfaCodeRequestSchema = z.object({ code: z.string().regex(/^[0-9]{6}$/) });
export type MfaCodeRequest = z.infer<typeof MfaCodeRequestSchema>;

/** POST /v1/auth/mfa/enroll/verify: recovery codes are returned once and never again. */
export const MfaEnrollVerifyResponseSchema = z.object({ recoveryCodes: z.array(z.string()).length(10) });
export type MfaEnrollVerifyResponse = z.infer<typeof MfaEnrollVerifyResponseSchema>;

/**
 * POST /v1/auth/mfa/login: the challenge from the password step plus EXACTLY ONE of
 * a 6-digit code or a recovery code (xxxx-xxxx-xxxx-xxxx-xxxx, case/dash tolerant on the server).
 */
export const MfaLoginRequestSchema = z
  .object({
    challenge: z.string().min(20).max(2048),
    code: z.string().regex(/^[0-9]{6}$/).optional(),
    recoveryCode: z.string().min(10).max(64).optional(),
  })
  .refine((v) => (v.code === undefined) !== (v.recoveryCode === undefined), {
    message: 'Provide either code or recoveryCode, not both',
  });
export type MfaLoginRequest = z.infer<typeof MfaLoginRequestSchema>;

/**
 * POST /v1/auth/login response. 'mfa_required' carries NO session cookie.
 * The 'ok' branch is non-strict: the server also returns { userId, orgId, role } for
 * backward compatibility with the pre-MFA response, and zod keeps/ignores extras.
 */
export const LoginResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok') }),
  z.object({ status: z.literal('mfa_required'), challenge: z.string().min(20) }),
  z.object({ status: z.literal('mfa_enrolment_required'), enrolToken: z.string().min(20) }),
]);
export type LoginResponse = z.infer<typeof LoginResponseSchema>;
