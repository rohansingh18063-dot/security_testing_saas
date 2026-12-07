import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  DNS_CHALLENGE_LABEL,
  DNS_CHALLENGE_VALUE_PREFIX,
  LIVE_ABUSE_LIMITS,
  LIVE_VERIFICATION_TTL_DAYS,
  WELL_KNOWN_CHALLENGE_PATH,
  WELL_KNOWN_MAX_BODY_BYTES,
} from '@audit/shared';
import type { LiveChallengeDto, OwnershipMethod } from '@audit/shared';
import { DbService } from '../db/db.service';
import { LiveAuditService } from './live-audit.service';
import { DNS_PORT, HTTP_FETCH_PORT } from './live-targets.config';
import { LiveTargetsRepo, TargetRow } from './live-targets.repo';
import { evaluateRedirect } from './pinned-connect';
import type { HttpFetchPort } from './pinned-connect';
import { DnsPort, LiveRefusal, resolveAndPin } from './target-validator';

export type VerifyOutcome =
  | 'verified'
  | 'not_found'
  | 'token_mismatch'
  | 'blocked_address'
  | 'redirect_refused'
  | 'timeout'
  | 'error'
  | 'rate_limited';

export interface VerifyResult {
  verified: boolean;
  outcome: VerifyOutcome;
}

/** 32 random bytes, base64url = 43 chars (matches the CHECK in 0027). A challenge, not a credential. */
export const newChallengeToken = (): string => randomBytes(32).toString('base64url');

/** Constant-time string compare (token comparison should not leak a matching prefix through timing). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function challengeFor(t: Pick<TargetRow, 'id' | 'scheme' | 'host' | 'port' | 'verificationToken'>): LiveChallengeDto {
  const defaultPort = t.scheme === 'https' ? 443 : 80;
  const authority = t.port === defaultPort ? t.host : `${t.host}:${t.port}`;
  return {
    targetId: t.id,
    dnsTxt: { name: `${DNS_CHALLENGE_LABEL}.${t.host}`, value: `${DNS_CHALLENGE_VALUE_PREFIX}${t.verificationToken}` },
    wellKnownFile: { url: `${t.scheme}://${authority}${WELL_KNOWN_CHALLENGE_PATH}`, body: t.verificationToken },
  };
}

/**
 * Ownership verification. Two methods:
 *  - dns_txt: TXT at `_audit-verify.<host>` equal to `audit-verify=<token>`. Proves control of the DNS zone.
 *  - well_known_file: GET <origin>/.well-known/audit-verify.txt whose body is exactly the token. Proves control of
 *    the web server that answers for that name (the stronger signal for "may I send traffic to THIS server").
 * Both methods first resolve the host and require every address to be public (resolveAndPin), so a verified target
 * is never an internal address, and the file check connects ONLY to the pinned IP (no rebinding between check and
 * fetch). Redirects are followed only within the same origin, at most LIVE_MAX_REDIRECTS hops.
 * Remote content (TXT strings, response bodies) is compared and discarded: never stored, never logged.
 * Every attempt is written to live_verification_attempts and live_audit; attempts are rate limited per target.
 */
@Injectable()
export class OwnershipService {
  constructor(
    private readonly db: DbService,
    private readonly repo: LiveTargetsRepo,
    private readonly audit: LiveAuditService,
    @Inject(DNS_PORT) private readonly dns: DnsPort,
    @Inject(HTTP_FETCH_PORT) private readonly http: HttpFetchPort,
  ) {}

  async verify(orgId: string, userId: string, targetId: string, method: OwnershipMethod): Promise<VerifyResult | null> {
    // 1) load + rate limit (own tx; the network check below must not hold a DB connection).
    const pre = await this.db.withTenant({ orgId, userId }, async (c) => {
      const t = await this.repo.getTarget(c, orgId, targetId);
      if (!t || t.status === 'revoked' || t.status === 'blocked') return { target: null as TargetRow | null, limited: false };
      const n = await this.repo.countAttemptsLastHour(c, orgId, targetId);
      return { target: t, limited: n >= LIVE_ABUSE_LIMITS.maxVerificationAttemptsPerTargetPerHour };
    });
    if (!pre.target) return null;
    const target = pre.target;
    if (pre.limited) {
      await this.finish(orgId, userId, target, method, 'rate_limited', []);
      return { verified: false, outcome: 'rate_limited' };
    }

    // 2) the network part, fully inside try: any failure is a fixed outcome code, never a thrown remote message.
    let outcome: VerifyOutcome = 'error';
    let ips: string[] = [];
    try {
      const pinned = await resolveAndPin(target.host, this.dns); // refuses private/metadata/internal answers
      ips = pinned.all;
      outcome =
        method === 'dns_txt'
          ? await this.checkDns(target)
          : await this.checkFile(target, pinned.pinnedIp);
    } catch (err) {
      outcome = err instanceof LiveRefusal ? 'blocked_address' : /timeout/i.test((err as Error).message) ? 'timeout' : 'error';
    }

    await this.finish(orgId, userId, target, method, outcome, ips);
    return { verified: outcome === 'verified', outcome };
  }

  private async checkDns(t: TargetRow): Promise<VerifyOutcome> {
    const name = `${DNS_CHALLENGE_LABEL}.${t.host}`;
    const records = await this.dns.resolveTxt(name);
    if (records.length === 0) return 'not_found';
    const expected = `${DNS_CHALLENGE_VALUE_PREFIX}${t.verificationToken}`;
    return records.some((r) => safeEqual(r.trim(), expected)) ? 'verified' : 'token_mismatch';
  }

  private async checkFile(t: TargetRow, pinnedIp: string): Promise<VerifyOutcome> {
    const origin = { scheme: t.scheme, host: t.host, port: t.port };
    let path = WELL_KNOWN_CHALLENGE_PATH;
    for (let hops = 0; ; hops++) {
      const res = await this.http.getOnce({
        origin,
        pinnedIp,
        path,
        maxBodyBytes: WELL_KNOWN_MAX_BODY_BYTES,
        timeoutMs: 8000,
      });
      if (res.status >= 300 && res.status < 400) {
        const d = evaluateRedirect(origin, res.location, hops);
        if (!d.follow) return 'redirect_refused';
        path = d.path;
        continue;
      }
      if (res.status === 404 || res.status === 410) return 'not_found';
      if (res.status !== 200) return 'error';
      if (res.truncated) return 'token_mismatch'; // a legitimate challenge file is ~43 bytes
      return safeEqual(res.body.trim(), t.verificationToken) ? 'verified' : 'token_mismatch';
    }
  }

  /** Records the attempt + audit and, on success, marks the target verified with the re-verify TTL. */
  private async finish(
    orgId: string,
    userId: string,
    t: TargetRow,
    method: OwnershipMethod,
    outcome: VerifyOutcome,
    ips: string[],
  ): Promise<void> {
    await this.db.withTenant({ orgId, userId }, async (c) => {
      await this.repo.insertAttempt(c, { orgId, targetId: t.id, method, outcome, resolvedIps: ips, userId });
      if (outcome === 'verified') {
        await this.repo.markVerified(c, orgId, t.id, method, LIVE_VERIFICATION_TTL_DAYS);
      } else {
        await this.repo.touchAttempt(c, orgId, t.id);
      }
      await this.repo.insertAudit(c, {
        orgId,
        actorType: 'user',
        actorUserId: userId,
        action: outcome === 'verified' ? 'verification_succeeded' : 'verification_attempt',
        targetId: t.id,
        host: t.host,
        outcome: outcome === 'verified' ? 'allowed' : 'refused',
        reasonCode: outcome === 'verified' ? null : outcome,
        metadata: { method },
      });
    });
  }
}
