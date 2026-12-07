import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { LoginRequestSchema, SignupRequestSchema } from '@audit/shared';
import type { LoginRequest, SignupRequest } from '@audit/shared';
import { AuthService, SessionResult } from './auth.service';
import { CSRF_COOKIE, SESSION_COOKIE } from './auth.types';
import { looksLikeToken, parseCookies } from './cookies';
import { ZodValidationPipe } from './zod.pipe';

/**
 * Auth endpoints under /v1/auth. CSRF is enforced by the globally registered CsrfGuard,
 * so clients call GET /auth/csrf first and echo the token in x-csrf-token on POSTs.
 * Bodies carry only ids and role, never hashes or tokens (the session token is cookie-only).
 */
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('csrf')
  csrf(@Res({ passthrough: true }) res: Response): { csrfToken: string } {
    const csrfToken = this.auth.newCsrfToken();
    res.cookie(CSRF_COOKIE, csrfToken, this.auth.csrfCookieOptions());
    res.setHeader('Cache-Control', 'no-store');
    return { csrfToken };
  }

  @Post('signup')
  async signup(
    @Body(new ZodValidationPipe(SignupRequestSchema)) body: SignupRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.auth.signup(body, meta(req));
    return this.respond(res, session);
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(LoginRequestSchema)) body: LoginRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.login(body, meta(req));
    if (result.status === 'mfa_required') {
      // No session cookie until the second step succeeds.
      res.setHeader('Cache-Control', 'no-store');
      return { status: 'mfa_required' as const, challenge: result.challenge };
    }
    if (result.status === 'mfa_enrolment_required') {
      // Org requires two-factor and this member has none (grace over): no session, only a short-lived enrolment token.
      res.setHeader('Cache-Control', 'no-store');
      return { status: 'mfa_enrolment_required' as const, enrolToken: result.enrolToken };
    }
    // 'ok' keeps the pre-MFA fields (userId, orgId, role) alongside the new status discriminator.
    return { status: 'ok' as const, ...this.respond(res, result) };
  }

  /** Idempotent: revokes the session if the cookie is valid-looking, always clears it. */
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (looksLikeToken(token)) await this.auth.logout(token);
    // clearCookie must repeat path/flags used when setting; maxAge is irrelevant here.
    const { maxAge: _maxAge, ...opts } = this.auth.sessionCookieOptions();
    res.clearCookie(SESSION_COOKIE, opts);
  }

  private respond(res: Response, s: SessionResult) {
    res.cookie(SESSION_COOKIE, s.token, this.auth.sessionCookieOptions());
    res.setHeader('Cache-Control', 'no-store');
    return { userId: s.userId, orgId: s.orgId, role: s.role };
  }
}

function meta(req: Request): { ip?: string; userAgent?: string } {
  const ua = req.headers['user-agent'];
  return { ip: req.ip, userAgent: typeof ua === 'string' ? ua : undefined };
}
