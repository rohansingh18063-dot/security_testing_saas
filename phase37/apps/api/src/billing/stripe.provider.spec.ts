// Jest. No network: the HTTP client is a jest.fn. Secrets below are obviously fake.
import { createHmac } from 'node:crypto';
import { WebhookVerificationError, type ProviderHttpClient } from './payment-provider';
import { StripeProvider } from './stripe.provider';

const SECRET = 'whsec_FAKE_FAKE_FAKE_FAKE_FAKE_FAKE_00';
const cfg = { secretKey: 'sk_test_FAKE_NOT_A_REAL_KEY', webhookSecret: SECRET, appBaseUrl: 'https://app.example.test' };

function make(configured = true) {
  const post = jest.fn();
  const http: ProviderHttpClient = { postForm: post };
  return { post, p: new StripeProvider(http, () => (configured ? cfg : null)) };
}

const body = (extra: object = {}) =>
  Buffer.from(JSON.stringify({ id: 'evt_1', type: 'invoice.paid', created: 1_700_000_000, data: { object: { id: 'in_1' } }, ...extra }));

function sign(raw: Buffer, t: number, secret = SECRET): string {
  return createHmac('sha256', secret).update(`${t}.`).update(raw).digest('hex');
}

describe('StripeProvider.verifyWebhook', () => {
  const now = new Date(1_700_000_100 * 1000); // 100 s after the signed timestamp

  it('accepts a correctly signed, fresh event and returns the neutral shape', () => {
    const { p } = make();
    const raw = body();
    const ev = p.verifyWebhook(raw, `t=1700000000,v1=${sign(raw, 1_700_000_000)}`, now);
    expect(ev).toEqual({ id: 'evt_1', type: 'invoice.paid', created: 1_700_000_000, object: { id: 'in_1' } });
  });

  it('accepts when ANY v1 matches (secret rotation sends several)', () => {
    const { p } = make();
    const raw = body();
    const bad = 'a'.repeat(64);
    expect(() => p.verifyWebhook(raw, `t=1700000000,v1=${bad},v1=${sign(raw, 1_700_000_000)}`, now)).not.toThrow();
  });

  it('rejects a tampered body, a wrong secret and a re-used signature on another timestamp', () => {
    const { p } = make();
    const raw = body();
    const good = sign(raw, 1_700_000_000);
    const tampered = body({ type: 'invoice.voided' });
    expect(() => p.verifyWebhook(tampered, `t=1700000000,v1=${good}`, now)).toThrow(new WebhookVerificationError('signature_mismatch'));
    expect(() => p.verifyWebhook(raw, `t=1700000000,v1=${sign(raw, 1_700_000_000, 'other')}`, now)).toThrow('signature_mismatch');
    expect(() => p.verifyWebhook(raw, `t=1700000001,v1=${good}`, now)).toThrow('signature_mismatch');
  });

  it('rejects an old but correctly signed event (replay window 300 s), and a far-future one', () => {
    const { p } = make();
    const raw = body();
    const sig = `t=1700000000,v1=${sign(raw, 1_700_000_000)}`;
    expect(() => p.verifyWebhook(raw, sig, new Date((1_700_000_000 + 301) * 1000))).toThrow('timestamp_out_of_tolerance');
    expect(() => p.verifyWebhook(raw, sig, new Date((1_700_000_000 - 301) * 1000))).toThrow('timestamp_out_of_tolerance');
    expect(() => p.verifyWebhook(raw, sig, new Date((1_700_000_000 + 300) * 1000))).not.toThrow();
  });

  it.each([
    [undefined, 'missing_signature'],
    ['', 'missing_signature'],
    ['garbage', 'malformed_signature'],
    ['t=abc,v1=' + 'a'.repeat(64), 'malformed_signature'],
    ['t=1700000000', 'malformed_signature'],
    ['t=1700000000,v1=zz', 'malformed_signature'],
  ])('header %p -> %s', (header, reason) => {
    const { p } = make();
    expect(() => p.verifyWebhook(body(), header as string | undefined, now)).toThrow(reason);
  });

  it('a validly signed body that is not an event object is malformed_body', () => {
    const { p } = make();
    const raw = Buffer.from('{"hello":1}');
    expect(() => p.verifyWebhook(raw, `t=1700000000,v1=${sign(raw, 1_700_000_000)}`, now)).toThrow('malformed_body');
  });

  it('the error message is only the fixed reason (nothing from the header or body leaks)', () => {
    const { p } = make();
    expect.assertions(1);
    try {
      p.verifyWebhook(body(), 't=1700000000,v1=' + 'b'.repeat(64), now);
    } catch (e) {
      expect((e as Error).message).toBe('signature_mismatch');
    }
  });
});

describe('StripeProvider while unconfigured', () => {
  it('reports not configured and makes NO request and builds no event', async () => {
    const { p, post } = make(false);
    expect(p.isConfigured()).toBe(false);
    await expect(p.createCheckoutSession({ orgId: 'o', existingCustomerId: null, priceId: 'price_x', successUrl: 'https://a.test/s', cancelUrl: 'https://a.test/c' })).rejects.toThrow(
      'not configured',
    );
    await expect(p.createPortalSession({ customerId: 'cus_x', returnUrl: 'https://a.test' })).rejects.toThrow('not configured');
    expect(() => p.verifyWebhook(body(), 't=1,v1=' + 'a'.repeat(64))).toThrow('not configured');
    expect(post).not.toHaveBeenCalled();
  });
});

describe('StripeProvider checkout (HTTP mocked)', () => {
  it('sends the key as a bearer header, ties the org via client_reference_id, and returns only an https url', async () => {
    const { p, post } = make();
    post.mockResolvedValue({ status: 200, body: { url: 'https://checkout.example.test/c/1' } });
    const out = await p.createCheckoutSession({
      orgId: '11111111-1111-4111-8111-111111111111',
      existingCustomerId: 'cus_FAKE',
      priceId: 'price_FAKE',
      successUrl: 'https://app.example.test/ok',
      cancelUrl: 'https://app.example.test/no',
    });
    expect(out.url).toBe('https://checkout.example.test/c/1');
    const [url, headers, form] = post.mock.calls[0]!;
    expect(url).toMatch(/^https:\/\/api\.stripe\.com\/v1\//);
    expect(headers.Authorization).toBe(`Bearer ${cfg.secretKey}`);
    expect(form.client_reference_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(form.customer).toBe('cus_FAKE');
  });

  it.each([
    [{ status: 500, body: { url: 'https://x.test' } }],
    [{ status: 200, body: { url: 'http://insecure.test' } }],
    [{ status: 200, body: { url: 'javascript:alert(1)' } }],
    [{ status: 200, body: {} }],
    [{ status: 200, body: null }],
  ])('refuses %j with a generic error', async (res) => {
    const { p, post } = make();
    post.mockResolvedValue(res);
    await expect(p.createPortalSession({ customerId: 'cus_FAKE', returnUrl: 'https://app.example.test' })).rejects.toThrow('payment provider request failed');
  });
});
