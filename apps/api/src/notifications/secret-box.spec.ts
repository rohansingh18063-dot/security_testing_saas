// Jest. Keys are random per run and obviously not real.
import { randomBytes } from 'node:crypto';
import { SIGNING_SECRET_PREFIX, SecretBox, generateSigningSecret } from './secret-box';

const DEST_A = '11111111-1111-4111-8111-111111111111';
const DEST_B = '22222222-2222-4222-8222-222222222222';
const key = () => randomBytes(32).toString('base64');

describe('generateSigningSecret', () => {
  it('has the recognisable prefix, 256 bits, and is unique', () => {
    const a = generateSigningSecret();
    expect(a.startsWith(SIGNING_SECRET_PREFIX)).toBe(true);
    expect(Buffer.from(a.slice(SIGNING_SECRET_PREFIX.length), 'base64url')).toHaveLength(32);
    expect(generateSigningSecret()).not.toBe(a);
  });
});

describe('SecretBox', () => {
  it('round-trips, and the ciphertext does not contain the plaintext', () => {
    const k = key(); // fixed for the whole test: key() returns a new value on every call
    const box = new SecretBox(() => k);
    const secret = generateSigningSecret();
    const blob = box.encrypt(secret, DEST_A);
    expect(blob.toString('utf8')).not.toContain(secret);
    expect(box.decrypt(blob, DEST_A)).toBe(secret);
    expect(box.isConfigured()).toBe(true);
  });

  it('a ciphertext copied to another destination fails (AAD = destination id)', () => {
    const k = key();
    const box = new SecretBox(() => k);
    const blob = box.encrypt('adwh_x', DEST_A);
    expect(() => box.decrypt(blob, DEST_B)).toThrow();
  });

  it('a different key or a tampered blob fails', () => {
    const blob = new SecretBox(() => key()).encrypt('adwh_x', DEST_A);
    expect(() => new SecretBox(() => key()).decrypt(blob, DEST_A)).toThrow();
    const k = key();
    const box = new SecretBox(() => k);
    const good = box.encrypt('adwh_x', DEST_A);
    good[good.length - 1] = good[good.length - 1]! ^ 0xff;
    expect(() => box.decrypt(good, DEST_A)).toThrow();
  });

  it.each([undefined, '', 'not-base64!!', Buffer.alloc(16).toString('base64')])('missing or invalid key %p is "not configured" with a secret-free message', (bad) => {
    const box = new SecretBox(() => bad as string | undefined);
    expect(box.isConfigured()).toBe(false);
    expect(() => box.encrypt('adwh_x', DEST_A)).toThrow('NOTIFY_SECRET_KEY is not set or is not 32 base64 bytes');
  });
});
