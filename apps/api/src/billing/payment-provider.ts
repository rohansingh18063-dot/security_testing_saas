/**
 * Payment provider port. Business code depends on this interface only; Stripe is one adapter (stripe.provider.ts).
 * Everything the provider returns is treated as untrusted input and validated by the caller.
 */

/** Provider event after signature verification, in a provider-neutral shape. */
export interface ProviderEvent {
  id: string;
  type: string;
  /** Unix seconds as reported by the provider. */
  created: number;
  /** The event's `data.object`. Untrusted shape: mappers read fields defensively. */
  object: Record<string, unknown>;
}

export class WebhookVerificationError extends Error {
  constructor(readonly reason: 'missing_signature' | 'malformed_signature' | 'timestamp_out_of_tolerance' | 'signature_mismatch' | 'malformed_body') {
    // The message is the fixed reason code: no header or body content is ever echoed.
    super(reason);
    this.name = 'WebhookVerificationError';
  }
}

export interface PaymentProvider {
  readonly name: 'stripe';
  /** False until every required secret is configured; callers answer 503-style "not configured". */
  isConfigured(): boolean;
  createCheckoutSession(input: {
    orgId: string;
    existingCustomerId: string | null;
    priceId: string;
    /** Fixed URLs built by the server from APP_BASE_URL. */
    successUrl: string;
    cancelUrl: string;
  }): Promise<{ url: string }>;
  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  /** Verifies the signature over the RAW body and parses it. Throws WebhookVerificationError. */
  verifyWebhook(rawBody: Buffer, signatureHeader: string | undefined, now?: Date): ProviderEvent;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

/** Minimal injectable HTTP client so the adapter never makes a call in unit tests. */
export interface ProviderHttpClient {
  postForm(url: string, headers: Record<string, string>, form: Record<string, string>): Promise<{ status: number; body: unknown }>;
}
export const PROVIDER_HTTP_CLIENT = Symbol('PROVIDER_HTTP_CLIENT');
