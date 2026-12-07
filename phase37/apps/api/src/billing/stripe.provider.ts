import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { readStripeConfig, type StripeConfig } from './billing.config';
import {
  PROVIDER_HTTP_CLIENT,
  WebhookVerificationError,
  type PaymentProvider,
  type ProviderEvent,
  type ProviderHttpClient,
} from './payment-provider';

export const STRIPE_CONFIG_SOURCE = Symbol('STRIPE_CONFIG_SOURCE');

/** Stripe's documented default replay tolerance for webhook timestamps. */
const TOLERANCE_SECONDS = 300;
const API_BASE = 'https://api.stripe.com/v1';

/**
 * Stripe adapter. UNCONFIGURED by default: with no STRIPE_* env isConfigured() is false and every network method
 * throws before any request is built. No Stripe SDK is used (no dependency to pin); only two form-encoded calls.
 *
 * TODO(pin on first install): endpoint paths and parameter names below are written from memory of Stripe's public
 * API (checkout/sessions, billing_portal/sessions) and have NOT been checked against the current docs or a pinned
 * API version. Verify them, and set the `Stripe-Version` header, before enabling FEATURE_BILLING_ENABLED.
 */
@Injectable()
export class StripeProvider implements PaymentProvider {
  readonly name = 'stripe' as const;

  constructor(
    @Inject(PROVIDER_HTTP_CLIENT) private readonly http: ProviderHttpClient,
    @Optional() @Inject(STRIPE_CONFIG_SOURCE) private readonly configSource: (() => StripeConfig | null) | null = null,
  ) {}

  private cfg(): StripeConfig | null {
    return (this.configSource ?? (() => readStripeConfig()))();
  }

  isConfigured(): boolean {
    return this.cfg() !== null;
  }

  private requireCfg(): StripeConfig {
    const c = this.cfg();
    if (!c) throw new Error('payment provider is not configured'); // fixed text, no variable names
    return c;
  }

  async createCheckoutSession(input: {
    orgId: string;
    existingCustomerId: string | null;
    priceId: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<{ url: string }> {
    const c = this.requireCfg();
    const form: Record<string, string> = {
      mode: 'subscription',
      'line_items[0][price]': input.priceId,
      'line_items[0][quantity]': '1',
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      // Our org id travels with the session so the signed completion event can be tied back to the org.
      client_reference_id: input.orgId,
    };
    if (input.existingCustomerId) form.customer = input.existingCustomerId;
    return this.redirectUrl('/checkout/sessions', c, form);
  }

  async createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }> {
    const c = this.requireCfg();
    return this.redirectUrl('/billing_portal/sessions', c, { customer: input.customerId, return_url: input.returnUrl });
  }

  private async redirectUrl(path: string, c: StripeConfig, form: Record<string, string>): Promise<{ url: string }> {
    const res = await this.http.postForm(`${API_BASE}${path}`, { Authorization: `Bearer ${c.secretKey}` }, form);
    const url = (res.body as { url?: unknown } | null)?.url;
    // Only an https URL from the provider is ever handed to the browser. Status and body are not logged here.
    if (res.status < 200 || res.status >= 300 || typeof url !== 'string' || !url.startsWith('https://')) {
      throw new Error('payment provider request failed');
    }
    return { url };
  }

  /**
   * Stripe-Signature: "t=<unix>,v1=<hex>[,v1=<hex>...]" where v1 = HMAC-SHA256(secret, `${t}.${rawBody}`).
   * Constant-time compare against every v1 (Stripe sends several while a secret is being rolled).
   */
  verifyWebhook(rawBody: Buffer, signatureHeader: string | undefined, now: Date = new Date()): ProviderEvent {
    const c = this.requireCfg();
    if (!signatureHeader) throw new WebhookVerificationError('missing_signature');
    if (!Buffer.isBuffer(rawBody)) throw new WebhookVerificationError('malformed_body');

    let t: string | undefined;
    const candidates: string[] = [];
    for (const part of signatureHeader.split(',')) {
      const i = part.indexOf('=');
      if (i < 1) continue;
      const k = part.slice(0, i).trim();
      const v = part.slice(i + 1).trim();
      if (k === 't') t = v;
      else if (k === 'v1' && /^[0-9a-f]{64}$/i.test(v)) candidates.push(v.toLowerCase());
    }
    if (!t || !/^\d{1,12}$/.test(t) || candidates.length === 0) throw new WebhookVerificationError('malformed_signature');

    const expected = createHmac('sha256', c.webhookSecret).update(`${t}.`).update(rawBody).digest();
    const ok = candidates.some((hex) => {
      const got = Buffer.from(hex, 'hex');
      return got.length === expected.length && timingSafeEqual(got, expected);
    });
    if (!ok) throw new WebhookVerificationError('signature_mismatch');

    // Timestamp is checked AFTER the signature so an attacker cannot probe the tolerance without a valid MAC.
    if (Math.abs(now.getTime() / 1000 - Number(t)) > TOLERANCE_SECONDS) {
      throw new WebhookVerificationError('timestamp_out_of_tolerance');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new WebhookVerificationError('malformed_body');
    }
    const ev = parsed as { id?: unknown; type?: unknown; created?: unknown; data?: { object?: unknown } };
    if (
      typeof ev?.id !== 'string' ||
      typeof ev.type !== 'string' ||
      typeof ev.created !== 'number' ||
      typeof ev.data?.object !== 'object' ||
      ev.data.object === null
    ) {
      throw new WebhookVerificationError('malformed_body');
    }
    return { id: ev.id, type: ev.type, created: ev.created, object: ev.data.object as Record<string, unknown> };
  }
}

/** Default HTTP client: global fetch (Node 18+), 10 s timeout, never follows redirects. */
@Injectable()
export class FetchProviderHttpClient implements ProviderHttpClient {
  async postForm(url: string, headers: Record<string, string>, form: Record<string, string>): Promise<{ status: number; body: unknown }> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      /* non-JSON error body: leave null */
    }
    return { status: res.status, body };
  }
}
