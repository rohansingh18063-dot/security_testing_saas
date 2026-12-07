import { BadRequestException, ConflictException, HttpException, UnauthorizedException } from '@nestjs/common';
import { MfaService, GENERIC_MFA_ERROR } from './mfa.service';
import { signChallenge, CHALLENGE_TTL_MS } from './challenge';
import { base32Decode, hotp } from './totp';

const USER = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const MASTER = Buffer.alloc(32, 3); // fake test key
const T0 = 1_700_000_000_000; // fixed clock
const STEP0 = Math.floor(T0 / 30_000);

/**
 * In-memory stand-in for the auth_mfa_* SQL functions (migration 0013), with the same
 * semantics: strictly-increasing step consumption, single-use recovery hashes, 55000 when
 * there is nothing pending. Routes by SQL text like the other specs in this folder.
 */
function makeFakeDb() {
  let row: { secret_enc: Buffer; enabled: boolean; last_used_step: number } | undefined;
  let recovery = new Map<string, boolean>(); // hex hash -> used
  const calls: string[] = [];
  const err55000 = () => Object.assign(new Error('state'), { code: '55000' });

  const client = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push(sql);
      if (sql.includes('auth_get_user_public')) return { rows: [{ user_id: USER, email: 'a@example.com' }] };
      if (sql.includes('auth_mfa_get')) return { rows: row ? [{ ...row }] : [] };
      if (sql.includes('auth_mfa_begin')) {
        if (row?.enabled) throw err55000();
        row = { secret_enc: params[1] as Buffer, enabled: false, last_used_step: 0 };
        return { rows: [] };
      }
      if (sql.includes('auth_mfa_enable')) {
        const step = Number(params[1]);
        if (!row || row.enabled || step <= row.last_used_step) throw err55000();
        row.enabled = true;
        row.last_used_step = step;
        return { rows: [] };
      }
      if (sql.includes('auth_mfa_consume_step')) {
        const step = Number(params[1]);
        const ok = !!row?.enabled && step > row.last_used_step;
        if (ok) row!.last_used_step = step;
        return { rows: [{ auth_mfa_consume_step: ok }] };
      }
      if (sql.includes('auth_mfa_set_recovery')) {
        recovery = new Map((params[1] as Buffer[]).map((h) => [h.toString('hex'), false]));
        return { rows: [] };
      }
      if (sql.includes('auth_mfa_use_recovery')) {
        const key = (params[1] as Buffer).toString('hex');
        const ok = !!row?.enabled && recovery.get(key) === false;
        if (ok) recovery.set(key, true);
        return { rows: [{ auth_mfa_use_recovery: ok }] };
      }
      if (sql.includes('auth_mfa_disable')) {
        row = undefined;
        recovery = new Map();
        return { rows: [] };
      }
      throw new Error(`unexpected sql: ${sql}`);
    }),
  };
  const db = { withoutTenant: jest.fn(async (fn: (c: typeof client) => unknown) => fn(client)) };
  return { db, calls, getRow: () => row };
}

function makeService() {
  const fake = makeFakeDb();
  const auth = {
    openSession: jest.fn(async (userId: string, orgId: string, role: string) => ({
      userId,
      orgId,
      role,
      token: 'fake-session-token',
      expiresAt: new Date(T0 + 864e5),
    })),
  };
  const config = { get: jest.fn((k: string) => (k === 'MFA_ENCRYPTION_KEY' ? MASTER.toString('base64') : undefined)) };
  const svc = new MfaService(fake.db as never, config as never, auth as never);
  svc.now = () => T0;
  return { svc, auth, ...fake };
}

/** Starts and verifies enrolment at the fixed clock; returns the raw secret and recovery codes. */
async function enrolled(ctx: ReturnType<typeof makeService>) {
  const start = await ctx.svc.enrollStart(USER);
  const secret = base32Decode(start.secretBase32);
  const { recoveryCodes } = await ctx.svc.enrollVerify(USER, hotp(secret, STEP0));
  return { secret, recoveryCodes, start };
}

const challenge = (now = T0) => signChallenge(MASTER, { userId: USER, orgId: ORG, role: 'owner' }, now);

describe('MfaService enrolment', () => {
  it('stores only the encrypted secret and returns a provisioning URI', async () => {
    const ctx = makeService();
    const start = await ctx.svc.enrollStart(USER);
    expect(start.otpauthUri).toContain('otpauth://totp/');
    expect(start.otpauthUri).toContain(start.secretBase32);
    const stored = ctx.getRow()!.secret_enc;
    expect(stored.toString('hex')).not.toContain(base32Decode(start.secretBase32).toString('hex'));
    expect(ctx.getRow()!.enabled).toBe(false);
  });

  it('enables MFA on a valid code and returns 10 recovery codes once', async () => {
    const ctx = makeService();
    const { recoveryCodes } = await enrolled(ctx);
    expect(recoveryCodes).toHaveLength(10);
    expect(ctx.getRow()!.enabled).toBe(true);
    expect(await ctx.svc.status(USER)).toEqual({ enabled: true });
  });

  it('rejects a wrong code during enrolment and leaves MFA off', async () => {
    const ctx = makeService();
    await ctx.svc.enrollStart(USER);
    await expect(ctx.svc.enrollVerify(USER, '000000')).rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.getRow()!.enabled).toBe(false);
  });

  it('refuses to restart enrolment while MFA is enabled', async () => {
    const ctx = makeService();
    await enrolled(ctx);
    await expect(ctx.svc.enrollStart(USER)).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('MfaService.login (second step)', () => {
  it('opens a session with a valid challenge and a fresh code', async () => {
    const ctx = makeService();
    const { secret } = await enrolled(ctx);
    ctx.svc.now = () => T0 + 30_000; // next step: the enrolment step is already consumed
    const s = await ctx.svc.login({ challenge: challenge(T0 + 30_000), code: hotp(secret, STEP0 + 1) }, {});
    expect(s.token).toBe('fake-session-token');
    expect(ctx.auth.openSession).toHaveBeenCalledWith(USER, ORG, 'owner', {});
  });

  it('rejects replay of a TOTP step that was already used', async () => {
    const ctx = makeService();
    const { secret } = await enrolled(ctx);
    ctx.svc.now = () => T0 + 30_000;
    const input = { challenge: challenge(T0 + 30_000), code: hotp(secret, STEP0 + 1) };
    await ctx.svc.login(input, {});
    const err = await ctx.svc.login(input, {}).catch((e) => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect(err.message).toBe(GENERIC_MFA_ERROR);
    expect(ctx.auth.openSession).toHaveBeenCalledTimes(1);
  });

  it('rejects the code that was used to finish enrolment (same step)', async () => {
    const ctx = makeService();
    const { secret } = await enrolled(ctx);
    await expect(ctx.svc.login({ challenge: challenge(), code: hotp(secret, STEP0) }, {})).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(ctx.auth.openSession).not.toHaveBeenCalled();
  });

  it('rejects an expired challenge even with a valid code', async () => {
    const ctx = makeService();
    const { secret } = await enrolled(ctx);
    const old = challenge(T0 - CHALLENGE_TTL_MS - 1);
    ctx.svc.now = () => T0 + 30_000;
    const err = await ctx.svc.login({ challenge: old, code: hotp(secret, STEP0 + 1) }, {}).catch((e) => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect(err.message).toBe(GENERIC_MFA_ERROR);
    expect(ctx.auth.openSession).not.toHaveBeenCalled();
  });

  it('rejects a tampered or foreign-key challenge', async () => {
    const ctx = makeService();
    const { secret } = await enrolled(ctx);
    ctx.svc.now = () => T0 + 30_000;
    const code = hotp(secret, STEP0 + 1);
    const good = challenge(T0 + 30_000);
    const [body, sig] = good.split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ userId: USER, orgId: ORG, role: 'owner', exp: T0 + 9e9, typ: 'mfa' })).toString('base64url');
    const foreign = signChallenge(Buffer.alloc(32, 4), { userId: USER, orgId: ORG, role: 'owner' }, T0 + 30_000);
    for (const bad of [`${forged}.${sig}`, `${body}.AAAA`, foreign, 'garbage']) {
      await expect(ctx.svc.login({ challenge: bad, code }, {})).rejects.toBeInstanceOf(UnauthorizedException);
    }
    expect(ctx.auth.openSession).not.toHaveBeenCalled();
  });

  it('accepts a recovery code exactly once', async () => {
    const ctx = makeService();
    const { recoveryCodes } = await enrolled(ctx);
    const input = { challenge: challenge(), recoveryCode: recoveryCodes[0]!.toUpperCase() };
    await ctx.svc.login(input, {});
    await expect(ctx.svc.login(input, {})).rejects.toBeInstanceOf(UnauthorizedException);
    expect(ctx.auth.openSession).toHaveBeenCalledTimes(1);
    // A different unused code still works.
    await ctx.svc.login({ challenge: challenge(), recoveryCode: recoveryCodes[1]! }, {});
    expect(ctx.auth.openSession).toHaveBeenCalledTimes(2);
  });

  it('blocks with 429 after 5 wrong codes, even when the 6th would be right', async () => {
    const ctx = makeService();
    const { secret } = await enrolled(ctx);
    ctx.svc.now = () => T0 + 30_000;
    const ch = challenge(T0 + 30_000);
    for (let i = 0; i < 5; i++) await ctx.svc.login({ challenge: ch, code: '000000' }, {}).catch(() => undefined);
    const err = await ctx.svc.login({ challenge: ch, code: hotp(secret, STEP0 + 1) }, {}).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    expect(ctx.auth.openSession).not.toHaveBeenCalled();
  });
});

describe('MfaService.disable and regenerateRecovery', () => {
  it('disable requires a valid code: a wrong code changes nothing', async () => {
    const ctx = makeService();
    await enrolled(ctx);
    ctx.svc.now = () => T0 + 30_000;
    await expect(ctx.svc.disable(USER, '000000')).rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.calls.some((c) => c.includes('auth_mfa_disable'))).toBe(false);
    expect(ctx.getRow()!.enabled).toBe(true);
  });

  it('disable with a valid fresh code removes MFA', async () => {
    const ctx = makeService();
    const { secret } = await enrolled(ctx);
    ctx.svc.now = () => T0 + 30_000;
    await ctx.svc.disable(USER, hotp(secret, STEP0 + 1));
    expect(ctx.getRow()).toBeUndefined();
    expect(await ctx.svc.status(USER)).toEqual({ enabled: false });
  });

  it('disable rejects a replayed step', async () => {
    const ctx = makeService();
    const { secret } = await enrolled(ctx);
    // Same step as enrolment: already consumed.
    await expect(ctx.svc.disable(USER, hotp(secret, STEP0))).rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.getRow()).toBeDefined();
  });

  it('regenerate requires a code, returns 10 new codes and invalidates the old ones', async () => {
    const ctx = makeService();
    const { secret, recoveryCodes: old } = await enrolled(ctx);
    await expect(ctx.svc.regenerateRecovery(USER, '000000')).rejects.toBeInstanceOf(BadRequestException);

    ctx.svc.now = () => T0 + 30_000;
    const { recoveryCodes } = await ctx.svc.regenerateRecovery(USER, hotp(secret, STEP0 + 1));
    expect(recoveryCodes).toHaveLength(10);
    await expect(ctx.svc.login({ challenge: challenge(T0 + 30_000), recoveryCode: old[0]! }, {})).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await ctx.svc.login({ challenge: challenge(T0 + 30_000), recoveryCode: recoveryCodes[0]! }, {});
  });
});

describe('MfaService key handling', () => {
  it('fails fast with a secret-free error when MFA_ENCRYPTION_KEY is missing', async () => {
    const ctx = makeService();
    (ctx.svc as unknown as { config: { get: () => undefined } }).config = { get: () => undefined };
    await expect(ctx.svc.enrollStart(USER)).rejects.toThrow('MFA_ENCRYPTION_KEY is not set');
  });
});
