import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { SsoStartQuerySchema } from '@audit/shared';
import { AuthService } from '../auth/auth.service';
import { SESSION_COOKIE } from '../auth/auth.types';
import { parseCookies } from '../auth/cookies';
import { SsoLoginService } from './sso-login.service';
import { webOrigin } from './sso-env';
import { SsoError } from './sso-error';

/** HttpOnly cookie that binds the callback to the browser that started the login (login-CSRF defence). */
export const SSO_BIND_COOKIE = 'audit_sso_bind';
const BIND_COOKIE_PATH = '/v1/auth/sso';

/**
 * Public browser-facing SSO endpoints: /v1/auth/sso/start and /v1/auth/sso/callback.
 * Both are GET navigations (the IdP redirects the browser), so the CSRF guard does not apply; the state value, the
 * single-use consumption and the binding cookie take its place. No JSON bodies, no tokens in any response body.
 * Results travel to the web app as redirects: the session as a cookie; MFA challenge / enrolment token in the URL
 * FRAGMENT (never sent to a server, never in access logs); failures as a stable code only.
 */
@Controller('auth/sso')
export class SsoAuthController {
  constructor(
    private readonly sso: SsoLoginService,
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Get('start')
  async start(@Query() query: Record<string, unknown>, @Req() req: Request, @Res() res: Response): Promise<void> {
    noStore(res);
    const parsed = SsoStartQuerySchema.safeParse(query);
    if (!parsed.success) return this.fail(res, new SsoError('sso_not_available', 'bad_query'));
    try {
      const { redirectUrl, binding } = await this.sso.start({ orgSlug: parsed.data.org, returnTo: parsed.data.returnTo }, meta(req));
      res.cookie(SSO_BIND_COOKIE, binding, this.bindCookie());
      res.redirect(302, redirectUrl);
    } catch (e) {
      this.fail(res, e);
    }
  }

  @Get('callback')
  async callback(@Query() query: Record<string, unknown>, @Req() req: Request, @Res() res: Response): Promise<void> {
    noStore(res);
    const binding = parseCookies(req.headers.cookie)[SSO_BIND_COOKIE];
    // The binding cookie is single-purpose: clear it whatever happens next.
    const { maxAge: _m, ...clear } = this.bindCookie();
    res.clearCookie(SSO_BIND_COOKIE, clear);
    const web = webOrigin(this.config);
    try {
      const out = await this.sso.handleCallback({ code: query.code, state: query.state, error: query.error }, binding, meta(req));
      switch (out.kind) {
        case 'session':
          res.cookie(SESSION_COOKIE, out.session.token, this.auth.sessionCookieOptions());
          return res.redirect(302, `${web}${out.returnTo}`);
        case 'mfa_challenge':
          return res.redirect(302, `${web}/login/mfa#challenge=${encodeURIComponent(out.challenge)}&next=${encodeURIComponent(out.returnTo)}`);
        case 'mfa_enrol':
          return res.redirect(302, `${web}/login/mfa-enrol#token=${encodeURIComponent(out.enrolToken)}&next=${encodeURIComponent(out.returnTo)}`);
        case 'verified':
          return res.redirect(302, `${web}${out.returnTo}?sso=verified`);
      }
    } catch (e) {
      this.fail(res, e);
    }
  }

  /** Only the stable code leaves the server. Unexpected errors become server_error. */
  private fail(res: Response, e: unknown): void {
    const code = e instanceof SsoError ? e.code : 'server_error';
    // 429 from RateWindow is an HttpException: surface it as a code too (the browser is mid-navigation).
    const limited = (e as { getStatus?: () => number })?.getStatus?.() === 429;
    res.redirect(302, `${webOrigin(this.config)}/login?sso_error=${limited ? 'rate_limited' : code}`);
  }

  private bindCookie(): CookieOptions {
    const raw = this.config.get<unknown>('COOKIE_SECURE');
    const secure = raw === undefined || raw === null || raw === '' ? this.config.get('NODE_ENV') === 'production' : raw === true || raw === 'true' || raw === '1';
    // Lax: the IdP's redirect back is a top-level GET navigation, which Lax cookies accompany. Scoped to the SSO path.
    return { httpOnly: true, secure, sameSite: 'lax', path: BIND_COOKIE_PATH, maxAge: 10 * 60 * 1000 };
  }
}

function noStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function meta(req: Request): { ip?: string; userAgent?: string } {
  const ua = req.headers['user-agent'];
  return { ip: req.ip, userAgent: typeof ua === 'string' ? ua : undefined };
}
