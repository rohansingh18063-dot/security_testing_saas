import { createHmac } from 'node:crypto';
import { InvalidJobTokenError, signJobToken, verifyJobToken } from './job-token';

const ORG = '11111111-1111-4111-8111-111111111111';
const UPLOAD = '22222222-2222-4222-8222-222222222222';
const OTHER_UPLOAD = '33333333-3333-4333-8333-333333333333';
const SECRET = 'test-only-fake-secret-0123456789abcdef-XXXX';

describe('job token', () => {
  const original = process.env.INGEST_JOB_SECRET;
  beforeEach(() => {
    process.env.INGEST_JOB_SECRET = SECRET;
    jest.useRealTimers();
  });
  afterAll(() => {
    if (original === undefined) delete process.env.INGEST_JOB_SECRET;
    else process.env.INGEST_JOB_SECRET = original;
  });

  it('round-trips orgId and uploadId', () => {
    const t = signJobToken({ orgId: ORG, uploadId: UPLOAD });
    expect(verifyJobToken(t)).toEqual({ orgId: ORG, uploadId: UPLOAD });
  });

  it('has the documented two-part base64url format', () => {
    const t = signJobToken({ orgId: ORG, uploadId: UPLOAD });
    const [p, s] = t.split('.') as [string, string];
    expect(t.split('.')).toHaveLength(2);
    expect(t).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    expect(payload).toMatchObject({ orgId: ORG, uploadId: UPLOAD });
    expect(typeof payload.exp).toBe('number');
    expect(s).toBe(createHmac('sha256', SECRET).update(p).digest('base64url'));
  });

  it('rejects a tampered payload (swapped upload id, original signature)', () => {
    const t = signJobToken({ orgId: ORG, uploadId: UPLOAD });
    const [p, s] = t.split('.') as [string, string];
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    payload.uploadId = OTHER_UPLOAD;
    const forged = `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${s}`;
    expect(() => verifyJobToken(forged)).toThrow(InvalidJobTokenError);
  });

  it('rejects a tampered signature', () => {
    const t = signJobToken({ orgId: ORG, uploadId: UPLOAD });
    const bad = t.slice(0, -2) + (t.endsWith('AA') ? 'BB' : 'AA');
    expect(() => verifyJobToken(bad)).toThrow(InvalidJobTokenError);
  });

  it('rejects an expired token', () => {
    jest.useFakeTimers().setSystemTime(new Date('2030-01-01T00:00:00Z'));
    const t = signJobToken({ orgId: ORG, uploadId: UPLOAD }, 60);
    jest.setSystemTime(new Date('2030-01-01T00:01:01Z'));
    expect(() => verifyJobToken(t)).toThrow(/expired/);
  });

  it('is valid just before expiry and defaults to a 2 hour TTL', () => {
    jest.useFakeTimers().setSystemTime(new Date('2030-01-01T00:00:00Z'));
    const t = signJobToken({ orgId: ORG, uploadId: UPLOAD });
    jest.setSystemTime(new Date('2030-01-01T01:59:00Z'));
    expect(verifyJobToken(t).uploadId).toBe(UPLOAD);
    jest.setSystemTime(new Date('2030-01-01T02:00:01Z'));
    expect(() => verifyJobToken(t)).toThrow(InvalidJobTokenError);
  });

  it('rejects a token signed with a different secret', () => {
    const t = signJobToken({ orgId: ORG, uploadId: UPLOAD });
    process.env.INGEST_JOB_SECRET = 'a-different-fake-secret-0123456789abcdef';
    expect(() => verifyJobToken(t)).toThrow(InvalidJobTokenError);
  });

  it('carries the uploadId it was minted for, so a caller can detect a wrong uploadId', () => {
    const t = signJobToken({ orgId: ORG, uploadId: UPLOAD });
    expect(verifyJobToken(t).uploadId).not.toBe(OTHER_UPLOAD);
  });

  it.each([
    ['empty string', ''],
    ['no dot', 'abcdef'],
    ['three parts', 'a.b.c'],
    ['empty parts', '.'],
    ['garbage', '!!!.???'],
    ['oversized', 'a'.repeat(5000)],
    ['not a string', undefined as unknown as string],
  ])('throws only InvalidJobTokenError for malformed input (%s)', (_name, input) => {
    expect(() => verifyJobToken(input)).toThrow(InvalidJobTokenError);
  });

  it('rejects a correctly signed token whose payload is not the expected shape', () => {
    const p = Buffer.from(JSON.stringify({ orgId: 'not-a-uuid', uploadId: UPLOAD, exp: 9999999999 })).toString('base64url');
    const sig = createHmac('sha256', SECRET).update(p).digest('base64url');
    expect(() => verifyJobToken(`${p}.${sig}`)).toThrow(InvalidJobTokenError);
  });

  it('refuses to sign or verify with a missing or short secret (plain Error, not a token error)', () => {
    process.env.INGEST_JOB_SECRET = 'short';
    expect(() => signJobToken({ orgId: ORG, uploadId: UPLOAD })).toThrow(/INGEST_JOB_SECRET/);
    expect(() => verifyJobToken('a.b')).toThrow(/INGEST_JOB_SECRET/);
  });
});
