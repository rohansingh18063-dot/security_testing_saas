import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { MfaCodeRequestSchema, MfaLoginRequestSchema } from '@audit/shared';
import type {
  MfaCodeRequest,
  MfaEnrollStartResponse,
  MfaEnrollVerifyResponse,
  MfaLoginRequest,
  MfaStatusResponse,
} from '@audit/shared';
import { AuthService } from '../auth.service';
import { AuthUser, SESSION_COOKIE } from '../auth.types';
import { CurrentUser } from '../current-user.decorator';
import { AllowWithoutMfaEnrolment } from '../permission-metadata';
import { SessionGuard } from '../session.guard';
import { ZodValidationPipe } from '../zod.pipe';
import { MfaService } from './mfa.service';

/**
 * /v1/auth/mfa/*. Everything except `login` requires a session. CSRF is enforced by the
 * globally registered CsrfGuard. Responses carrying secrets or recovery codes are no-store.
 */
@Controller('auth/mfa')
export class MfaController {
  constructor(
    private readonly mfa: MfaService,
    private readonly auth: AuthService,
  ) {}

  @Get('status')
  @AllowWithoutMfaEnrolment()
  @UseGuards(SessionGuard)
  status(@CurrentUser() user: AuthUser): Promise<MfaStatusResponse> {
    return this.mfa.status(user.userId);
  }

  @Post('enroll/start')
  @AllowWithoutMfaEnrolment()
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async enrollStart(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MfaEnrollStartResponse> {
    res.setHeader('Cache-Control', 'no-store');
    return this.mfa.enrollStart(user.userId);
  }

  @Post('enroll/verify')
  @AllowWithoutMfaEnrolment()
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async enrollVerify(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(MfaCodeRequestSchema)) body: MfaCodeRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MfaEnrollVerifyResponse> {
    res.setHeader('Cache-Control', 'no-store');
    return this.mfa.enrollVerify(user.userId, body.code);
  }

  /** Second login step: public (no session yet), authenticated by the signed challenge. */
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(MfaLoginRequestSchema)) body: MfaLoginRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ua = req.headers['user-agent'];
    const s = await this.mfa.login(body, { ip: req.ip, userAgent: typeof ua === 'string' ? ua : undefined });
    res.cookie(SESSION_COOKIE, s.token, this.auth.sessionCookieOptions());
    res.setHeader('Cache-Control', 'no-store');
    // Same body as AuthController.login's 'ok' branch.
    return { status: 'ok' as const, userId: s.userId, orgId: s.orgId, role: s.role };
  }

  @Post('recovery/regenerate')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async regenerate(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(MfaCodeRequestSchema)) body: MfaCodeRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MfaEnrollVerifyResponse> {
    res.setHeader('Cache-Control', 'no-store');
    return this.mfa.regenerateRecovery(user.userId, body.code);
  }

  @Post('disable')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async disable(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(MfaCodeRequestSchema)) body: MfaCodeRequest,
  ): Promise<void> {
    await this.mfa.disable(user.userId, body.code);
  }
}
