// Jest. Deterministic: fixed secret, body and timestamps.
import { signWebhook, verifyWebhookSignature } from './webhook-signing';

const SECRET = 'adwh_FAKE_SECRET_FOR_TESTS_ONLY_0000000000';
const BODY = '{"version":1,"kind":"audit.finished"}';
const T = 1_700_000_000;

describe('webhook signing', () => {
  it('has the documented shape and is deterministic', () => {
    const h = signWebhook(SECRET, BODY, T);
    expect(h).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
    expect(signWebhook(SECRET, BODY, T)).toBe(h);
  });

  it('the reference verifier accepts what the signer produced', () => {
    expect(verifyWebhookSignature(SECRET, BODY, signWebhook(SECRET, BODY, T), T + 10)).toBe(true);
  });

  it('rejects a changed body, a wrong secret and a changed timestamp (the timestamp is inside the MAC)', () => {
    const h = signWebhook(SECRET, BODY, T);
    expect(verifyWebhookSignature(SECRET, BODY + ' ', h, T)).toBe(false);
    expect(verifyWebhookSignature('adwh_other', BODY, h, T)).toBe(false);
    expect(verifyWebhookSignature(SECRET, BODY, h.replace(`t=${T}`, `t=${T + 1}`), T + 1)).toBe(false);
  });

  it('rejects replays outside the 300 s window, accepts at the boundary', () => {
    const h = signWebhook(SECRET, BODY, T);
    expect(verifyWebhookSignature(SECRET, BODY, h, T + 300)).toBe(true);
    expect(verifyWebhookSignature(SECRET, BODY, h, T + 301)).toBe(false);
    expect(verifyWebhookSignature(SECRET, BODY, h, T - 301)).toBe(false);
  });

  it.each([undefined, '', 'garbage', 't=1', 'v1=abc', `t=${T},v1=short`, `t=abc,v1=${'a'.repeat(64)}`])('rejects malformed header %p', (h) => {
    expect(verifyWebhookSignature(SECRET, BODY, h as string | undefined, T)).toBe(false);
  });

  it('covers multi-byte bodies byte-exactly (UTF-8)', () => {
    const body = '{"label":"café ✓"}';
    expect(verifyWebhookSignature(SECRET, body, signWebhook(SECRET, body, T), T)).toBe(true);
  });

  it('the secret never appears in the header', () => {
    expect(signWebhook(SECRET, BODY, T)).not.toContain(SECRET);
  });
});
