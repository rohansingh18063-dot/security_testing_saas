import { createHmac } from 'node:crypto';
import { InvalidWorkerTokenError, WORKER_SCOPES, signWorkerToken, verifyWorkerToken } from './worker-token';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const SNAP = '33333333-3333-4333-8333-333333333333';
const DEL = '44444444-4444-4444-8444-444444444444';
const PROJ = '55555555-5555-4555-8555-555555555555';
const SECRET = 'test-only-fake-worker-secret-0123456789-XXXX';

function forge(payload: Record<string, unknown>, secret = SECRET): string {
  const part = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${part}.${createHmac('sha256', secret).update(part).digest().toString('base64url')}`;
}

describe('worker token', () => {
  const original = process.env.WORKER_TOKEN_SECRET;
  beforeEach(() => {
    process.env.WORKER_TOKEN_SECRET = SECRET;
    jest.useRealTimers();
  });
  afterAll(() => {
    if (original === undefined) delete process.env.WORKER_TOKEN_SECRET;
    else process.env.WORKER_TOKEN_SECRET = original;
  });

  it('round-trips an audit token', () => {
    const t = signWorkerToken({ orgId: ORG, scope: 'audit', auditId: AUDIT });
    expect(verifyWorkerToken(t, { scope: 'audit' })).toEqual({ orgId: ORG, scope: 'audit', auditId: AUDIT });
  });

  it('round-trips a detect token', () => {
    const t = signWorkerToken({ orgId: ORG, scope: 'detect', snapshotId: SNAP });
    expect(verifyWorkerToken(t, { scope: 'detect' })).toEqual({ orgId: ORG, scope: 'detect', snapshotId: SNAP });
  });

  it('round-trips a delete token bound to a deletion id', () => {
    const t = signWorkerToken({ orgId: ORG, scope: 'delete', deletionId: DEL });
    expect(verifyWorkerToken(t, { scope: 'delete' })).toEqual({ orgId: ORG, scope: 'delete', deletionId: DEL });
  });

  it('does not accept a delete token on audit or detect routes, nor the reverse', () => {
    const del = signWorkerToken({ orgId: ORG, scope: 'delete', deletionId: DEL });
    expect(() => verifyWorkerToken(del, { scope: 'audit' })).toThrow(InvalidWorkerTokenError);
    expect(() => verifyWorkerToken(del, { scope: 'detect' })).toThrow(InvalidWorkerTokenError);
    const audit = signWorkerToken({ orgId: ORG, scope: 'audit', auditId: AUDIT });
    expect(() => verifyWorkerToken(audit, { scope: 'delete' })).toThrow(InvalidWorkerTokenError);
  });

  it('round-trips a github token bound to a project id', () => {
    const t = signWorkerToken({ orgId: ORG, scope: 'github', projectId: PROJ });
    expect(verifyWorkerToken(t, { scope: 'github' })).toEqual({ orgId: ORG, scope: 'github', projectId: PROJ });
  });

  it('does not accept a github token on audit, detect or delete routes, nor the reverse', () => {
    const gh = signWorkerToken({ orgId: ORG, scope: 'github', projectId: PROJ });
    for (const scope of ['audit', 'detect', 'delete'] as const) {
      expect(() => verifyWorkerToken(gh, { scope })).toThrow(InvalidWorkerTokenError);
    }
    const audit = signWorkerToken({ orgId: ORG, scope: 'audit', auditId: AUDIT });
    const det = signWorkerToken({ orgId: ORG, scope: 'detect', snapshotId: SNAP });
    const del = signWorkerToken({ orgId: ORG, scope: 'delete', deletionId: DEL });
    for (const t of [audit, det, del]) {
      expect(() => verifyWorkerToken(t, { scope: 'github' })).toThrow(InvalidWorkerTokenError);
    }
  });

  it('refuses to sign a github token without a project id, or with a non-UUID one', () => {
    expect(() => signWorkerToken({ orgId: ORG, scope: 'github' })).toThrow(/projectId/);
    expect(() => signWorkerToken({ orgId: ORG, scope: 'github', projectId: 'nope' })).toThrow(/projectId/);
  });

  it('rejects a validly signed token with a malformed projectId', () => {
    const t = forge({ typ: 'worker', orgId: ORG, scope: 'github', projectId: 'x', exp: Math.floor(Date.now() / 1000) + 60 });
    expect(() => verifyWorkerToken(t, { scope: 'github' })).toThrow(InvalidWorkerTokenError);
  });

  it('refuses a non-UUID deletion id', () => {
    expect(() => signWorkerToken({ orgId: ORG, scope: 'delete', deletionId: 'nope' })).toThrow();
  });

  it('rejects a token used for the other scope', () => {
    const t = signWorkerToken({ orgId: ORG, scope: 'detect', snapshotId: SNAP });
    expect(() => verifyWorkerToken(t, { scope: 'audit' })).toThrow(InvalidWorkerTokenError);
  });

  it("rejects a validly signed token whose typ is not 'worker'", () => {
    const t = forge({ typ: 'ingest', orgId: ORG, scope: 'audit', exp: Math.floor(Date.now() / 1000) + 60 });
    expect(() => verifyWorkerToken(t, { scope: 'audit' })).toThrow(InvalidWorkerTokenError);
  });

  it('rejects a token signed with another secret (e.g. the ingest secret)', () => {
    const t = forge(
      { typ: 'worker', orgId: ORG, scope: 'audit', exp: Math.floor(Date.now() / 1000) + 60 },
      'another-secret-another-secret-another-1',
    );
    expect(() => verifyWorkerToken(t, { scope: 'audit' })).toThrow(/bad signature/);
  });

  it('rejects expired tokens', () => {
    const t = signWorkerToken({ orgId: ORG, scope: 'audit', auditId: AUDIT }, 1);
    jest.useFakeTimers().setSystemTime(Date.now() + 5000);
    expect(() => verifyWorkerToken(t, { scope: 'audit' })).toThrow(/expired/);
  });

  it('rejects a tampered payload', () => {
    const t = signWorkerToken({ orgId: ORG, scope: 'audit', auditId: AUDIT });
    const [, sig] = t.split('.');
    const evil = Buffer.from(
      JSON.stringify({ typ: 'worker', orgId: ORG, scope: 'audit', auditId: SNAP, exp: 9999999999 }),
    ).toString('base64url');
    expect(() => verifyWorkerToken(`${evil}.${sig}`, { scope: 'audit' })).toThrow(/bad signature/);
  });

  it.each(['', 'abc', 'a.b.c', '.', 'x'.repeat(2000)])('rejects malformed token %#', (t) => {
    expect(() => verifyWorkerToken(t, { scope: 'audit' })).toThrow(InvalidWorkerTokenError);
  });

  it('throws a plain Error (not a token error) when the secret is missing or short', () => {
    process.env.WORKER_TOKEN_SECRET = 'short';
    expect(() => signWorkerToken({ orgId: ORG, scope: 'audit', auditId: AUDIT })).toThrow(/WORKER_TOKEN_SECRET/);
    let caught: unknown;
    try {
      verifyWorkerToken('a.b', { scope: 'audit' });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(InvalidWorkerTokenError);
  });

  it('refuses to sign non-UUID ids', () => {
    expect(() => signWorkerToken({ orgId: 'nope', scope: 'audit' })).toThrow();
  });
  describe('Phase 3-7 scopes (ai, sandbox, remediation, live)', () => {
    const RUN = '66666666-6666-4666-8666-666666666666';
    const ALL = ['detect', 'audit', 'delete', 'github', 'ai', 'sandbox', 'remediation', 'live'] as const;
    const mint = (scope: (typeof ALL)[number]): string => {
      switch (scope) {
        case 'detect':
          return signWorkerToken({ orgId: ORG, scope, snapshotId: SNAP });
        case 'audit':
        case 'ai':
          return signWorkerToken({ orgId: ORG, scope, auditId: AUDIT });
        case 'delete':
          return signWorkerToken({ orgId: ORG, scope, deletionId: SNAP });
        case 'github':
          return signWorkerToken({ orgId: ORG, scope, projectId: PROJ });
        case 'sandbox':
          return signWorkerToken({ orgId: ORG, scope, sandboxRunId: RUN });
        case 'remediation':
          return signWorkerToken({ orgId: ORG, scope, snapshotId: SNAP });
        case 'live':
          return signWorkerToken({ orgId: ORG, scope });
      }
    };

    it('exposes one scope list', () => {
      expect([...WORKER_SCOPES]).toEqual([...ALL]);
    });

    it.each(ALL)('round-trips a %s token and verifies only on its own scope', (scope) => {
      const t = mint(scope);
      expect(verifyWorkerToken(t, { scope }).scope).toBe(scope);
      for (const other of ALL.filter((x) => x !== scope)) {
        expect(() => verifyWorkerToken(t, { scope: other })).toThrow(/wrong scope/);
      }
    });

    it('carries sandboxRunId and snapshotId through sign and verify', () => {
      expect(verifyWorkerToken(mint('sandbox'), { scope: 'sandbox' })).toEqual({ orgId: ORG, scope: 'sandbox', sandboxRunId: RUN });
      expect(verifyWorkerToken(mint('remediation'), { scope: 'remediation' })).toEqual({ orgId: ORG, scope: 'remediation', snapshotId: SNAP });
    });

    it('refuses to sign sandbox, ai and remediation tokens without their binding field', () => {
      expect(() => signWorkerToken({ orgId: ORG, scope: 'sandbox' })).toThrow(/sandboxRunId/);
      expect(() => signWorkerToken({ orgId: ORG, scope: 'ai' })).toThrow(/auditId/);
      expect(() => signWorkerToken({ orgId: ORG, scope: 'remediation' })).toThrow(/snapshotId/);
      expect(() => signWorkerToken({ orgId: ORG, scope: 'sandbox', sandboxRunId: 'nope' })).toThrow(/sandboxRunId/);
    });

    it('rejects a validly signed sandbox token with no sandboxRunId, and an unknown scope', () => {
      const exp = Math.floor(Date.now() / 1000) + 60;
      expect(() => verifyWorkerToken(forge({ typ: 'worker', orgId: ORG, scope: 'sandbox', exp }), { scope: 'sandbox' })).toThrow(InvalidWorkerTokenError);
      expect(() => verifyWorkerToken(forge({ typ: 'worker', orgId: ORG, scope: 'root', exp }), { scope: 'live' })).toThrow(InvalidWorkerTokenError);
      expect(() => signWorkerToken({ orgId: ORG, scope: 'root' as never })).toThrow(/invalid scope/);
    });

    it('an audit or github token cannot be used on any of the new scopes', () => {
      const audit = signWorkerToken({ orgId: ORG, scope: 'audit', auditId: AUDIT });
      const gh = signWorkerToken({ orgId: ORG, scope: 'github', projectId: PROJ });
      for (const scope of ['ai', 'sandbox', 'remediation', 'live'] as const) {
        expect(() => verifyWorkerToken(audit, { scope })).toThrow(InvalidWorkerTokenError);
        expect(() => verifyWorkerToken(gh, { scope })).toThrow(InvalidWorkerTokenError);
      }
    });
  });
});
