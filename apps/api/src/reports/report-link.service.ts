import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { REPORT_LINK_TTL_SECONDS } from './report-types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Short-lived download tokens. token = "<expUnixSeconds>.<base64url HMAC-SHA256(secret, reportId|userId|exp)>".
 * Binding the user id means a link copied to another account is useless; the download endpoint also
 * requires a session, so a leaked URL alone does not give access. Verification is timing-safe and
 * returns a plain boolean (no hint about which part failed).
 */
@Injectable()
export class ReportLinkService {
  constructor(private readonly config: ConfigService) {}

  private secret(): string {
    // REPORT_URL_SECRET is added to env.schema.ts by the integrator (min 32 chars); re-checked here.
    const s = this.config.get<string>('REPORT_URL_SECRET');
    if (typeof s !== 'string' || s.length < 32) throw new Error('REPORT_URL_SECRET is not configured');
    return s;
  }

  private mac(reportId: string, userId: string, exp: number): Buffer {
    return createHmac('sha256', this.secret()).update(`${reportId.toLowerCase()}|${userId.toLowerCase()}|${exp}`).digest();
  }

  sign(reportId: string, userId: string, now: Date = new Date()): { token: string; expiresAt: Date } {
    if (!UUID_RE.test(reportId) || !UUID_RE.test(userId)) throw new Error('ids must be UUIDs');
    const exp = Math.floor(now.getTime() / 1000) + REPORT_LINK_TTL_SECONDS;
    const token = `${exp}.${this.mac(reportId, userId, exp).toString('base64url')}`;
    return { token, expiresAt: new Date(exp * 1000) };
  }

  verify(token: unknown, reportId: string, userId: string, now: Date = new Date()): boolean {
    if (typeof token !== 'string' || token.length > 200) return false;
    const m = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (!m) return false;
    const exp = Number(m[1]);
    if (!Number.isSafeInteger(exp) || Math.floor(now.getTime() / 1000) >= exp) return false;
    const given = Buffer.from(m[2]!, 'base64url');
    const want = this.mac(reportId, userId, exp);
    return given.length === want.length && timingSafeEqual(given, want);
  }
}
