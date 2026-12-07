import { ConflictException, Inject, Injectable, OnModuleInit, Optional, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import type { CookieOptions } from 'express';
import type { LoginRequest, SignupRequest } from '@audit/shared';
import { DbService } from '../db/db.service';
import { AuthRole } from './auth.types';
import { hashToken } from './cookies';
import { LOGIN_GATE } from './login-gate';
import type { LoginGate } from './login-gate';
import { LoginThrottle } from './login-throttle';
import { signChallenge } from './mfa/challenge';
import { parseMasterKey } from './mfa/crypto';

// OWASP Argon2id minimum-recommended profile: 19 MiB, 2 iterations, 1 lane.
export const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** One message for every login failure so callers cannot tell unknown email from bad password. */
export const GENERIC_LOGIN_ERROR = 'Invalid email or password';

export type SessionResult = {
  userId: string;
  orgId: string;
  role: AuthRole;
  /** Raw opaque token: goes into the cookie only; never stored, never logged. */
  token: string;
  expiresAt: Date;
};

/** Login outcome: a session, or an MFA challenge (no session, no cookie). */
export type LoginResult =
  | ({ status: 'ok' } & SessionResult)
  | { status: 'mfa_required'; challenge: string }
  | { status: 'mfa_enrolment_required'; enrolToken: string };

export type RequestMeta ={ ip?: string; userAgent?: string };

@Injectable()
export class AuthService implements OnModuleInit {
  // Memoised so the dummy hash is computed once, with the same cost parameters as real hashes.
  private dummyHash?: Promise<string>;

  constructor(
    private readonly db: DbService,
    private readonly config: ConfigService,
    private readonly throttle: LoginThrottle,
    // Organisation sign-in policy (SSO-only / two-factor required), provided by LoginGateModule. Optional only so that
    // unit tests can build the service without it; the app always imports LoginGateModule.
    @Optional() @Inject(LOGIN_GATE) private readonly loginGate?: LoginGate,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.getDummyHash();
  }

  hashPassword(password: string): Promise<string> {
    return argon2.hash(password, ARGON2_OPTIONS);
  }

  /** Never throws on malformed hashes: any verification problem is simply "no match". */
  private async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= argon2.hash(randomBytes(24).toString('base64url'), ARGON2_OPTIONS);
    return this.dummyHash;
  }

  async signup(input: SignupRequest, meta: RequestMeta): Promise<SessionResult> {
    const passwordHash = await this.hashPassword(input.password);
    let account: { user_id: string; org_id: string } | undefined;
    try {
      account = await this.db.withoutTenant(async (client) => {
        const res = await client.query<{ user_id: string; org_id: string }>(
          'select * from auth_create_account($1::text, $2::text, $3::text)',
          [input.email, passwordHash, input.orgName],
        );
        return res.rows[0];
      });
    } catch (err) {
      // 23505 = unique_violation (email already registered, case-insensitive).
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictException('Unable to create account with these details');
      }
      throw err;
    }
    if (!account) throw new Error('auth_create_account returned no row');
    return this.openSession(account.user_id, account.org_id, 'owner', meta);
  }

  async login(input: LoginRequest, meta: RequestMeta): Promise<LoginResult> {
    const key = LoginThrottle.key(meta.ip, input.email);
    await this.throttle.assertAllowed(key); // 429 before any hashing work

    const user = await this.db.withoutTenant(async (client) => {
      const res = await client.query<{
        user_id: string;
        password_hash: string | null;
        org_id: string;
        role: string;
        mfa_enabled: boolean;
      }>('select * from auth_get_user_by_email($1::text)', [input.email]);
      return res.rows[0];
    });

    // Always run exactly one Argon2id verification, against a dummy hash when the account is
    // unknown (or has no password, e.g. SSO-only), so response time does not reveal existence.
    const hash = user?.password_hash ?? (await this.getDummyHash());
    const ok = await this.verify(hash, input.password);

    if (!user || !user.password_hash || !ok || (user.role !== 'owner' && user.role !== 'member')) {
      await this.throttle.recordFailure(key);
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR);
    }

    await this.throttle.reset(key);
    // Org policy AFTER the password check (an 'sso_required' answer confirms the account exists, fine for someone who
    // just proved the password) and BEFORE the MFA challenge / session.
    if (this.loginGate) {
      const gate = await this.loginGate.afterPasswordVerified(user.user_id, user.org_id);
      if (gate.action === 'enrol_required') return { status: 'mfa_enrolment_required', enrolToken: gate.enrolToken };
    }
    if (user.mfa_enabled) {
      // Password step passed but NO session yet: hand back a signed 5-minute challenge. The
      // second step (POST /auth/mfa/login) opens the session. Reached only after the single
      // Argon2 verification above, so timing and the generic error for bad credentials are unchanged.
      const master = parseMasterKey(this.config.get<string>('MFA_ENCRYPTION_KEY'));
      return {
        status: 'mfa_required',
        challenge: signChallenge(master, { userId: user.user_id, orgId: user.org_id, role: user.role }),
      };
    }
    return { status: 'ok', ...(await this.openSession(user.user_id, user.org_id, user.role, meta)) };
  }

  async logout(token: string): Promise<void> {
    await this.db.withoutTenant(async (client) => {
      await client.query('select auth_revoke_session($1::bytea)', [hashToken(token)]);
    });
  }

  /**
   * Creates a session row (storing only SHA-256 of the token) and returns the raw token.
   * Public so the MFA second step can open the session; callers must have authenticated the user.
   */
  async openSession(userId: string, orgId: string, role: AuthRole, meta: RequestMeta): Promise<SessionResult> {
    const token = randomBytes(32).toString('base64url'); // 43 chars, 256 bits of entropy
    const expiresAt = new Date(Date.now() + this.ttlMs());
    await this.db.withoutTenant(async (client) => {
      await client.query('select auth_create_session($1::uuid, $2::uuid, $3::bytea, $4::timestamptz, $5::inet, $6::text)', [
        userId,
        orgId,
        hashToken(token),
        expiresAt,
        meta.ip ?? null,
        meta.userAgent ? meta.userAgent.slice(0, 256) : null,
      ]);
    });
    return { userId, orgId, role, token, expiresAt };
  }

  private ttlMs(): number {
    const days = Number(this.config.get('SESSION_TTL_DAYS') ?? 7);
    return (Number.isFinite(days) && days > 0 ? days : 7) * 24 * 60 * 60 * 1000;
  }

  private secure(): boolean {
    const raw = this.config.get<unknown>('COOKIE_SECURE');
    if (raw === undefined || raw === null || raw === '') return this.config.get('NODE_ENV') === 'production';
    return raw === true || raw === 'true' || raw === '1';
  }

  /** Session cookie: HttpOnly, SameSite=Lax, Path=/, Secure per COOKIE_SECURE, 7-day (TTL) lifetime. */
  sessionCookieOptions(): CookieOptions {
    return { httpOnly: true, secure: this.secure(), sameSite: 'lax', path: '/', maxAge: this.ttlMs() };
  }

  /** CSRF cookie must be readable by the web app's JS (double-submit), hence not HttpOnly. */
  csrfCookieOptions(): CookieOptions {
    return { httpOnly: false, secure: this.secure(), sameSite: 'lax', path: '/', maxAge: this.ttlMs() };
  }

  newCsrfToken(): string {
    return randomBytes(32).toString('base64url');
  }
}
