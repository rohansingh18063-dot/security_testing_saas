import { Body, Controller, Delete, Get, HttpCode, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import { MfaPolicyInputSchema, SsoConfigInputSchema, SsoEnforceRequestSchema } from '@audit/shared';
import type { MfaPolicyDto, MfaPolicyInput, SsoConfigDto, SsoConfigInput, SsoEnforceRequest } from '@audit/shared';
import { CurrentUser, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { AllowWithoutMfaEnrolment, AnyMember, PermissionGuard, RequirePermission } from '../rbac/permission.guard';
import { MfaEnforcementService } from './mfa-enforcement.service';
import { SsoConfigService } from './sso-config.service';
import { SSO_BIND_COOKIE } from './sso-auth.controller';
import { SsoLoginService } from './sso-login.service';

/**
 * Session-protected administration of SSO and the two-factor rule. Lives in SsoAdminModule (not SsoModule) because it
 * needs PermissionGuard from RbacModule, which itself imports SsoModule: keeping this controller out of SsoModule
 * avoids a module cycle. CSRF is enforced globally on every non-GET route here.
 */
@Controller()
@UseGuards(SessionGuard, PermissionGuard)
export class SsoAdminController {
  constructor(
    private readonly configs: SsoConfigService,
    private readonly login: SsoLoginService,
    private readonly policy: MfaEnforcementService,
    private readonly config: ConfigService,
  ) {}

  // ---------------------------------------------------------------- SSO configuration

  @Get('sso/config')
  @RequirePermission('sso.manage')
  getConfig(@CurrentUser() user: AuthUser): Promise<SsoConfigDto> {
    return this.configs.get(user);
  }

  @Put('sso/config')
  @RequirePermission('sso.manage')
  saveConfig(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(SsoConfigInputSchema)) body: SsoConfigInput,
    @Req() req: Request,
  ): Promise<SsoConfigDto> {
    return this.configs.save(user, body, req.ip);
  }

  @Delete('sso/config')
  @HttpCode(204)
  @RequirePermission('sso.manage')
  async removeConfig(@CurrentUser() user: AuthUser, @Req() req: Request): Promise<void> {
    await this.configs.remove(user, req.ip);
  }

  /** Starts the owner's test sign-in; the web app navigates the browser to `redirectUrl`. */
  @Post('sso/config/verify-start')
  @HttpCode(200)
  @RequirePermission('sso.manage')
  async verifyStart(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ redirectUrl: string }> {
    const ua = req.headers['user-agent'];
    const { redirectUrl, binding } = await this.login.startVerification(user, { ip: req.ip, userAgent: typeof ua === 'string' ? ua : undefined });
    res.cookie(SSO_BIND_COOKIE, binding, this.bindCookie());
    res.setHeader('Cache-Control', 'no-store');
    return { redirectUrl };
  }

  /** Owner-only (permission 'sso.enforce' is owner-only; the service re-checks the live role). */
  @Post('sso/config/enforce')
  @HttpCode(200)
  @RequirePermission('sso.enforce')
  enforce(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(SsoEnforceRequestSchema)) body: SsoEnforceRequest,
    @Req() req: Request,
  ): Promise<SsoConfigDto> {
    return this.configs.setEnforce(user, body.enforce, req.ip);
  }

  // ---------------------------------------------------------------- two-factor policy

  /** Every member may read the rule (the banner needs it), including a blocked one (they must reach enrolment). */
  @Get('mfa-policy')
  @AnyMember()
  @AllowWithoutMfaEnrolment()
  getPolicy(@CurrentUser() user: AuthUser): Promise<MfaPolicyDto> {
    return this.policy.getPolicy(user);
  }

  @Put('mfa-policy')
  @RequirePermission('mfa_policy.manage')
  setPolicy(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(MfaPolicyInputSchema)) body: MfaPolicyInput,
    @Req() req: Request,
  ): Promise<MfaPolicyDto> {
    return this.policy.setPolicy(user, body, req.ip);
  }

  private bindCookie(): CookieOptions {
    const raw = this.config.get<unknown>('COOKIE_SECURE');
    const secure = raw === undefined || raw === null || raw === '' ? this.config.get('NODE_ENV') === 'production' : raw === true || raw === 'true' || raw === '1';
    return { httpOnly: true, secure, sameSite: 'lax', path: '/v1/auth/sso', maxAge: 10 * 60 * 1000 };
  }
}
