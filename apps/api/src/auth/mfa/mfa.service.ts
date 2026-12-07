import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  MfaEnrollStartResponse,
  MfaEnrollVerifyResponse,
  MfaLoginRequest,
  MfaStatusResponse,
} from '@audit/shared';
import { DbService } from '../../db/db.service';
import { AuthService, RequestMeta, SessionResult } from '../auth.service';
import { MfaAttemptLimiter } from './attempt-limiter';
import { verifyChallenge } from './challenge';
import { decryptSecret, deriveKey, encryptSecret, KEY_INFO_RECOVERY, parseMasterKey } from './crypto';
import { generateRecoveryCodes, hashRecoveryCode } from './recovery';
import { base32Encode, generateTotpSecret, otpauthUri, verifyTotp } from './totp';

export const MFA_ISSUER = 'Audit SaaS';
/** One message for every second-step failure (bad/expired challenge, wrong code, replay, no MFA). */
export const GENERIC_MFA_ERROR = 'Invalid or expired code';

type MfaRow = { secret_enc: Buffer; enabled: boolean; last_used_step: string | number };

/**
 * All persistence goes through the auth_mfa_* SECURITY DEFINER functions (migration 0013);
 * audit_app has no table privileges on user_mfa. Secrets, codes and hashes are never logged.
 */
@Injectable()
export class MfaService {
  private readonly limiter = new MfaAttemptLimiter();
  /** Clock seam for tests. */
  now: () => number = () => Date.now();

  constructor(
    private readonly db: DbService,
    private readonly config: ConfigService,
    private readonly auth: AuthService,
  ) {}

  private master(): Buffer {
    return parseMasterKey(this.config.get<string>('MFA_ENCRYPTION_KEY'));
  }

  private async getRow(userId: string): Promise<MfaRow | undefined> {
    return this.db.withoutTenant(async (client) => {
      const res = await client.query<MfaRow>('select * from auth_mfa_get($1::uuid)', [userId]);
      return res.rows[0];
    });
  }

  async status(userId: string): Promise<MfaStatusResponse> {
    const row = await this.getRow(userId);
    return { enabled: row?.enabled === true };
  }

  async enrollStart(userId: string): Promise<MfaEnrollStartResponse> {
    const master = this.master();
    const account = await this.db.withoutTenant(async (client) => {
      const res = await client.query<{ email: string }>('select * from auth_get_user_public($1::uuid)', [userId]);
      return res.rows[0]?.email;
    });
    if (!account) throw new UnauthorizedException('Authentication required');

    const secret = generateTotpSecret();
    try {
      await this.db.withoutTenant(async (client) => {
        await client.query('select auth_mfa_begin($1::uuid, $2::bytea)', [userId, encryptSecret(secret, master, userId)]);
      });
    } catch (err) {
      if ((err as { code?: string }).code === '55000') {
        throw new ConflictException('Two-factor authentication is already turned on');
      }
      throw err;
    }
    const secretBase32 = base32Encode(secret);
    return { otpauthUri: otpauthUri(MFA_ISSUER, account, secretBase32), secretBase32 };
  }

  async enrollVerify(userId: string, code: string): Promise<MfaEnrollVerifyResponse> {
    const master = this.master();
    this.limiter.assertAllowed(userId, this.now());
    const row = await this.getRow(userId);
    if (row?.enabled) throw new ConflictException('Two-factor authentication is already turned on');
    if (!row) throw new BadRequestException('Start setup first');

    const step = verifyTotp(decryptSecret(row.secret_enc, master, userId), code, this.now());
    if (step === null) {
      this.limiter.recordFailure(userId, this.now());
      throw new BadRequestException(GENERIC_MFA_ERROR);
    }
    const codes = generateRecoveryCodes();
    const hashes = this.hashAll(codes, master);
    try {
      // One transaction: either MFA is enabled WITH its recovery codes, or neither.
      await this.db.withoutTenant(async (client) => {
        await client.query('select auth_mfa_enable($1::uuid, $2::bigint)', [userId, step]);
        await client.query('select auth_mfa_set_recovery($1::uuid, $2::bytea[])', [userId, hashes]);
      });
    } catch (err) {
      // 55000: no pending enrolment (a concurrent verify already enabled it, or the step was replayed).
      if ((err as { code?: string }).code === '55000') throw new BadRequestException(GENERIC_MFA_ERROR);
      throw err;
    }
    this.limiter.reset(userId);
    return { recoveryCodes: codes };
  }

  /** Second login step. Never reveals WHICH check failed. */
  async login(input: MfaLoginRequest, meta: RequestMeta): Promise<SessionResult> {
    const master = this.master();
    const claims = verifyChallenge(master, input.challenge, this.now());
    if (!claims) throw new UnauthorizedException(GENERIC_MFA_ERROR);
    const { userId } = claims;

    this.limiter.assertAllowed(userId, this.now()); // 429 before any crypto/DB work
    const ok = input.code !== undefined
      ? await this.verifyAndConsumeCode(userId, input.code, master)
      : await this.consumeRecovery(userId, input.recoveryCode ?? '', master);
    if (!ok) {
      this.limiter.recordFailure(userId, this.now());
      throw new UnauthorizedException(GENERIC_MFA_ERROR);
    }
    this.limiter.reset(userId);
    return this.auth.openSession(userId, claims.orgId, claims.role, meta);
  }

  /** Generates 10 new recovery codes, invalidating all old ones. Needs a valid current code. */
  async regenerateRecovery(userId: string, code: string): Promise<MfaEnrollVerifyResponse> {
    const master = this.master();
    await this.requireValidCode(userId, code, master);
    const codes = generateRecoveryCodes();
    const hashes = this.hashAll(codes, master);
    await this.db.withoutTenant(async (client) => {
      await client.query('select auth_mfa_set_recovery($1::uuid, $2::bytea[])', [userId, hashes]);
    });
    return { recoveryCodes: codes };
  }

  /** Turns MFA off. Needs a valid current code, so a stolen session alone cannot remove the factor. */
  async disable(userId: string, code: string): Promise<void> {
    const master = this.master();
    await this.requireValidCode(userId, code, master);
    await this.db.withoutTenant(async (client) => {
      await client.query('select auth_mfa_disable($1::uuid)', [userId]);
    });
  }

  // --- internals -----------------------------------------------------------------------------

  // The Buffer[] is sent as a bytea[] parameter. Unverified assumption: node-pg serialises an array
  // of Buffers as '{"\\x..."}' (believed to be supported); if an integration test shows otherwise,
  // pass hex strings and use decode(h, 'hex') in SQL instead.
  private hashAll(codes: string[], master: Buffer): Buffer[] {
    const key = deriveKey(master, KEY_INFO_RECOVERY);
    return codes.map((c) => hashRecoveryCode(c, key)!);
  }

  /** Limiter + verify + atomic step consumption for code-gated actions. */
  private async requireValidCode(userId: string, code: string, master: Buffer): Promise<void> {
    this.limiter.assertAllowed(userId, this.now());
    if (!(await this.verifyAndConsumeCode(userId, code, master))) {
      this.limiter.recordFailure(userId, this.now());
      throw new BadRequestException(GENERIC_MFA_ERROR);
    }
    this.limiter.reset(userId);
  }

  /**
   * True only if the code matches a step in the window AND that step is newer than the last
   * accepted one. The comparison runs in the database (auth_mfa_consume_step) so two
   * concurrent requests with the same code cannot both succeed.
   */
  private async verifyAndConsumeCode(userId: string, code: string, master: Buffer): Promise<boolean> {
    const row = await this.getRow(userId);
    if (!row?.enabled) return false;
    const step = verifyTotp(decryptSecret(row.secret_enc, master, userId), code, this.now());
    if (step === null) return false;
    return this.db.withoutTenant(async (client) => {
      const res = await client.query<{ auth_mfa_consume_step: boolean }>(
        'select auth_mfa_consume_step($1::uuid, $2::bigint) as auth_mfa_consume_step',
        [userId, step],
      );
      return res.rows[0]?.auth_mfa_consume_step === true;
    });
  }

  private async consumeRecovery(userId: string, recoveryCode: string, master: Buffer): Promise<boolean> {
    const hash = hashRecoveryCode(recoveryCode, deriveKey(master, KEY_INFO_RECOVERY));
    if (!hash) return false;
    return this.db.withoutTenant(async (client) => {
      const res = await client.query<{ auth_mfa_use_recovery: boolean }>(
        'select auth_mfa_use_recovery($1::uuid, $2::bytea) as auth_mfa_use_recovery',
        [userId, hash],
      );
      return res.rows[0]?.auth_mfa_use_recovery === true;
    });
  }
}
