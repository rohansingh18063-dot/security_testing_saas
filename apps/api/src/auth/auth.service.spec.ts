import { ConflictException, HttpException, Logger, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import * as argon2 from 'argon2';
import { AuthService, ARGON2_OPTIONS, GENERIC_LOGIN_ERROR } from './auth.service';
import { LoginThrottle } from './login-throttle';
import { verifyChallenge } from './mfa/challenge';

// Wrap argon2.verify so tests can count calls while still running the real implementation.
jest.mock('argon2', () => {
  const actual = jest.requireActual('argon2');
  return { ...actual, verify: jest.fn(actual.verify) };
});

type Row = Record<string, unknown>;
const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = '22222222-2222-4222-8222-222222222222';
const PASSWORD = 'correct horse battery staple';

/** Fake DbService: routes by SQL text and records every query for assertions. */
function makeDb(handlers: Record<string, (params: unknown[]) => Row[] | Promise<Row[]>>) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      const key = Object.keys(handlers).find((k) => sql.includes(k));
      if (!key) throw new Error(`unexpected sql: ${sql}`);
      return { rows: await handlers[key]!(params) };
    }),
  };
  const db = { withoutTenant: jest.fn(async (fn: (c: typeof client) => unknown) => fn(client)) };
  return { db, calls };
}

function makeService(
  handlers: Parameters<typeof makeDb>[0],
  env: Record<string, unknown> = {},
) {
  const { db, calls } = makeDb(handlers);
  const config = { get: jest.fn((k: string) => env[k]) };
  const throttle = new LoginThrottle();
  const svc = new AuthService(db as never, config as never, throttle);
  return { svc, calls, throttle };
}

describe('AuthService', () => {
  let storedHash: string;
  const verifyMock = argon2.verify as unknown as jest.Mock;

  beforeAll(async () => {
    storedHash = await argon2.hash(PASSWORD, ARGON2_OPTIONS);
  });
  beforeEach(() => verifyMock.mockClear());

  const userRow = () => [
    { user_id: USER_ID, password_hash: storedHash, org_id: ORG_ID, role: 'owner', mfa_enabled: false },
  ];

  describe('login', () => {
    it('returns the same generic error for unknown email and wrong password', async () => {
      const unknown = makeService({ auth_get_user_by_email: () => [] });
      const wrong = makeService({ auth_get_user_by_email: userRow });

      const e1 = await unknown.svc.login({ email: 'nobody@example.com', password: 'whatever-password-1' }, {}).catch((e) => e);
      const e2 = await wrong.svc.login({ email: 'a@example.com', password: 'wrong-password-123' }, {}).catch((e) => e);

      expect(e1).toBeInstanceOf(UnauthorizedException);
      expect(e2).toBeInstanceOf(UnauthorizedException);
      expect(e1.getStatus()).toBe(e2.getStatus());
      expect(e1.message).toBe(GENERIC_LOGIN_ERROR);
      expect(e2.message).toBe(GENERIC_LOGIN_ERROR);
      expect(e1.getResponse()).toEqual(e2.getResponse());
    });

    it('spends one Argon2id verification even when the email is unknown', async () => {
      const { svc } = makeService({ auth_get_user_by_email: () => [] });
      await svc.login({ email: 'nobody@example.com', password: 'whatever-password-1' }, {}).catch(() => undefined);
      expect(verifyMock).toHaveBeenCalledTimes(1);
      // The dummy hash must use the same Argon2id parameters as real hashes.
      const dummy = verifyMock.mock.calls[0]![0] as string;
      expect(dummy).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    });

    it('treats a user without a password hash (SSO-only) as a generic failure', async () => {
      const { svc } = makeService({
        auth_get_user_by_email: () => [{ ...userRow()[0], password_hash: null }],
      });
      await expect(svc.login({ email: 'a@example.com', password: PASSWORD }, {})).rejects.toThrow(GENERIC_LOGIN_ERROR);
      expect(verifyMock).toHaveBeenCalledTimes(1);
    });

    it('opens a session and stores only the SHA-256 of the token', async () => {
      const { svc, calls } = makeService({
        auth_get_user_by_email: userRow,
        auth_create_session: () => [{ auth_create_session: 'sess' }],
      });
      const result = await svc.login({ email: 'a@example.com', password: PASSWORD }, { ip: '203.0.113.7', userAgent: 'jest' });
      if (result.status !== 'ok') throw new Error('expected a session, got an MFA challenge');

      expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const create = calls.find((c) => c.sql.includes('auth_create_session'))!;
      const tokenHash = create.params[2] as Buffer;
      expect(Buffer.isBuffer(tokenHash)).toBe(true);
      expect(tokenHash.equals(createHash('sha256').update(result.token).digest())).toBe(true);
      // The raw token is never passed to the database.
      expect(create.params).not.toContain(result.token);
      expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6.9 * 864e5);
    });

    describe('with MFA enabled', () => {
      // Fake key for tests only: 32 bytes of 0x01, base64.
      const FAKE_MFA_KEY = Buffer.alloc(32, 1).toString('base64');
      const mfaUser = () => [{ ...userRow()[0], mfa_enabled: true }];

      it('returns mfa_required with a verifiable challenge and opens NO session', async () => {
        const { svc, calls } = makeService(
          { auth_get_user_by_email: mfaUser, auth_create_session: () => [{}] },
          { MFA_ENCRYPTION_KEY: FAKE_MFA_KEY },
        );
        const result = await svc.login({ email: 'a@example.com', password: PASSWORD }, {});
        if (result.status !== 'mfa_required') throw new Error('expected mfa_required');

        expect(calls.some((c) => c.sql.includes('auth_create_session'))).toBe(false);
        const claims = verifyChallenge(Buffer.alloc(32, 1), result.challenge);
        expect(claims).toMatchObject({ userId: USER_ID, orgId: ORG_ID, role: 'owner', typ: 'mfa' });
        expect(JSON.stringify(result)).not.toContain('token');
      });

      it('still gives the generic error for a wrong password (no MFA hint)', async () => {
        const { svc } = makeService({ auth_get_user_by_email: mfaUser }, { MFA_ENCRYPTION_KEY: FAKE_MFA_KEY });
        const err = await svc.login({ email: 'a@example.com', password: 'wrong-password-123' }, {}).catch((e) => e);
        expect(err).toBeInstanceOf(UnauthorizedException);
        expect(err.message).toBe(GENERIC_LOGIN_ERROR);
      });

      it('fails loudly (500, not a silent bypass) when MFA_ENCRYPTION_KEY is missing', async () => {
        const { svc, calls } = makeService({ auth_get_user_by_email: mfaUser, auth_create_session: () => [{}] });
        await expect(svc.login({ email: 'a@example.com', password: PASSWORD }, {})).rejects.toThrow(/MFA_ENCRYPTION_KEY/);
        expect(calls.some((c) => c.sql.includes('auth_create_session'))).toBe(false);
      });
    });

    it('blocks with 429 after 5 failures without doing any hashing work', async () => {
      const { svc } = makeService({ auth_get_user_by_email: userRow });
      for (let i = 0; i < 5; i++) {
        await svc.login({ email: 'a@example.com', password: 'wrong-password-123' }, { ip: '198.51.100.1' }).catch(() => undefined);
      }
      verifyMock.mockClear();
      const err = await svc.login({ email: 'A@Example.com', password: PASSWORD }, { ip: '198.51.100.1' }).catch((e) => e);
      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(429);
      expect(verifyMock).not.toHaveBeenCalled();
    });

    it('never logs or returns the password or its hash', async () => {
      const spies = [
        jest.spyOn(Logger.prototype, 'log'),
        jest.spyOn(Logger.prototype, 'warn'),
        jest.spyOn(Logger.prototype, 'error'),
        jest.spyOn(console, 'log'),
        jest.spyOn(console, 'error'),
      ].map((s) => s.mockImplementation(() => undefined));

      const { svc } = makeService({
        auth_get_user_by_email: userRow,
        auth_create_session: () => [{}],
      });
      const ok = await svc.login({ email: 'a@example.com', password: PASSWORD }, {});
      const bad = await svc.login({ email: 'a@example.com', password: 'wrong-password-123' }, {}).catch((e) => e);

      const serialized = JSON.stringify([ok, bad.getResponse(), ...spies.flatMap((s) => s.mock.calls)]);
      expect(serialized).not.toContain(PASSWORD);
      expect(serialized).not.toContain('wrong-password-123');
      expect(serialized).not.toContain(storedHash);
      expect(serialized).not.toContain('$argon2');
      jest.restoreAllMocks();
    });
  });

  describe('signup', () => {
    it('hashes with Argon2id (19456 KiB, t=2, p=1) and sends only the hash to the database', async () => {
      const { svc, calls } = makeService({
        auth_create_account: () => [{ user_id: USER_ID, org_id: ORG_ID }],
        auth_create_session: () => [{}],
      });
      const result = await svc.signup({ email: 'new@example.com', password: PASSWORD, orgName: 'Acme' }, {});

      const create = calls.find((c) => c.sql.includes('auth_create_account'))!;
      expect(create.params[1]).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(create.params).not.toContain(PASSWORD);
      expect(result).toMatchObject({ userId: USER_ID, orgId: ORG_ID, role: 'owner' });
      expect(JSON.stringify(result)).not.toContain('$argon2');
    });

    it('maps a unique violation to 409 without leaking details', async () => {
      const { svc } = makeService({
        auth_create_account: () => {
          throw Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' });
        },
      });
      const err = await svc.signup({ email: 'dup@example.com', password: PASSWORD, orgName: 'Acme' }, {}).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.message).not.toMatch(/constraint|duplicate key/i);
    });
  });

  describe('cookie flags', () => {
    it('session cookie is HttpOnly, SameSite=Lax, Path=/, 7 days, Secure when COOKIE_SECURE=true', () => {
      const { svc } = makeService({}, { COOKIE_SECURE: true, SESSION_TTL_DAYS: 7 });
      expect(svc.sessionCookieOptions()).toEqual({
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
    });

    it('CSRF cookie is readable by JS (not HttpOnly) but keeps SameSite=Lax', () => {
      const { svc } = makeService({}, { COOKIE_SECURE: 'true' });
      const o = svc.csrfCookieOptions();
      expect(o.httpOnly).toBe(false);
      expect(o.sameSite).toBe('lax');
      expect(o.secure).toBe(true);
    });

    it('Secure is off when COOKIE_SECURE=false and defaults on in production', () => {
      expect(makeService({}, { COOKIE_SECURE: false }).svc.sessionCookieOptions().secure).toBe(false);
      expect(makeService({}, { NODE_ENV: 'production' }).svc.sessionCookieOptions().secure).toBe(true);
    });

    it('falls back to a 7-day TTL on an invalid SESSION_TTL_DAYS', () => {
      const { svc } = makeService({}, { SESSION_TTL_DAYS: 'abc' });
      expect(svc.sessionCookieOptions().maxAge).toBe(7 * 24 * 60 * 60 * 1000);
    });
  });
});
