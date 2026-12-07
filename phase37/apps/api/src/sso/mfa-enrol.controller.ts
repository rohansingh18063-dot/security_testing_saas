import { BadRequestException, Body, ConflictException, Controller, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { MfaEnrolStartRequestSchema, MfaEnrolVerifyRequestSchema } from '@audit/shared';
import type { MfaEnrolStartRequest, MfaEnrolVerifyRequest, MfaEnrollStartResponse, MfaEnrollVerifyResponse } from '@audit/shared';
import { AuthService } from '../auth/auth.service';
import { SESSION_COOKIE } from '../auth/auth.types';
import { MfaAttemptLimiter } from '../auth/mfa/attempt-limiter';
import { parseMasterKey } from '../auth/mfa/crypto';
import { MfaService } from '../auth/mfa/mfa.service';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { verifyEnrolToken, type EnrolClaims } from './enrol-token';
import { MfaEnforcementService } from './mfa-enforcement.service';

const GENERIC = 'This enrolment link is invalid or has expired. Sign in again.';

/**
 * Enrolment BEFORE a session exists, for members the org's two-factor rule blocks. Authenticated by the
 * enrol token (signed, 10 min, own key and type; see enrol-token.ts), not by a cookie, so there is no CSRF
 * cookie to double-submit: the token in the JSON body is itself a secret the browser holds in memory only.
 * CsrfGuard still applies globally; the web app calls GET /auth/csrf first like any other POST (cheap, keeps one rule).
 *
 * The session is opened only after a code from the NEW secret verifies. Wrong codes are rate limited per user
 * (shared limiter class with the normal MFA step; per process, see its note). Once two-factor is on, both endpoints
 * refuse (409), so a captured token cannot re-enrol or reopen sessions.
 */
@Controller('auth/mfa-enrol')
export class MfaEnrolController {
  private readonly limiter = new MfaAttemptLimiter();

  constructor(
    private readonly mfa: MfaService,
    private readonly auth: AuthService,
    private readonly enforcement: MfaEnforcementService,
    private readonly config: ConfigService,
  ) {}

  @Post('start')
  @HttpCode(200)
  async start(
    @Body(new ZodValidationPipe(MfaEnrolStartRequestSchema)) body: MfaEnrolStartRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MfaEnrollStartResponse> {
    res.setHeader('Cache-Control', 'no-store');
    const claims = this.claims(body.enrolToken);
    await this.assertNotEnrolled(claims.userId);
    return this.mfa.enrollStart(claims.userId);
  }

  @Post('verify')
  @HttpCode(200)
  async verify(
    @Body(new ZodValidationPipe(MfaEnrolVerifyRequestSchema)) body: MfaEnrolVerifyRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MfaEnrollVerifyResponse & { status: 'ok'; role: 'owner' | 'member' }> {
    res.setHeader('Cache-Control', 'no-store');
    const claims = this.claims(body.enrolToken);
    this.limiter.assertAllowed(claims.userId);
    await this.assertNotEnrolled(claims.userId);

    let result: MfaEnrollVerifyResponse;
    try {
      result = await this.mfa.enrollVerify(claims.userId, body.code);
    } catch (e) {
      // Count only "wrong code" style failures toward the limit.
      if (e instanceof BadRequestException || e instanceof UnauthorizedException) this.limiter.recordFailure(claims.userId);
      throw e;
    }
    this.limiter.reset(claims.userId);

    // The org may have switched to SSO-only while the member was enrolling: a password-origin token must not
    // open a session then. (Throws 403 sso_required.) For SSO-origin tokens the first factor was the IdP.
    if (claims.via === 'password') await this.enforcement.afterPasswordVerified(claims.userId, claims.orgId);

    const ua = req.headers['user-agent'];
    const s = await this.auth.openSession(claims.userId, claims.orgId, claims.role, { ip: req.ip, userAgent: typeof ua === 'string' ? ua : undefined });
    res.cookie(SESSION_COOKIE, s.token, this.auth.sessionCookieOptions());
    return { status: 'ok', role: s.role, recoveryCodes: result.recoveryCodes };
  }

  private claims(token: string): EnrolClaims {
    const c = verifyEnrolToken(parseMasterKey(this.config.get<string>('MFA_ENCRYPTION_KEY')), token);
    if (!c) throw new UnauthorizedException(GENERIC);
    return c;
  }

  private async assertNotEnrolled(userId: string): Promise<void> {
    const s = await this.mfa.status(userId);
    if (s.enabled) throw new ConflictException({ message: 'Two-factor is already on. Sign in normally.', code: 'already_enrolled' });
  }
}
