/**
 * Billing configuration. Same style as github.config.ts: functions over an injectable env so tests never touch
 * process.env, and every value is read at call time (the flag can be flipped by redeploy without code changes).
 *
 * FEATURE_BILLING_ENABLED defaults to OFF. Off means:
 *   - the checkout / portal / invoices / webhook routes answer 404 { code: 'feature_disabled' };
 *   - quota enforcement is skipped (nobody is blocked by a plan cap while billing is not live);
 *   - usage METERING still runs (it only stores counts and cost numbers, so history exists on the day it is enabled).
 * The usage summary endpoint stays readable and says billingEnabled=false.
 */
export type Env = Record<string, string | undefined>;

export function isBillingEnabled(env: Env = process.env): boolean {
  return env.FEATURE_BILLING_ENABLED === 'true';
}

export interface StripeConfig {
  /** Server-side API key. Never logged, never returned. */
  secretKey: string;
  /** Webhook endpoint signing secret (whsec_...). */
  webhookSecret: string;
  /** Public web origin used to build return URLs; fixed by config, never taken from a request. */
  appBaseUrl: string;
}

/** All three or nothing: a half-configured Stripe is treated as not configured. */
export function readStripeConfig(env: Env = process.env): StripeConfig | null {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim();
  const appBaseUrl = env.APP_BASE_URL?.trim().replace(/\/+$/, '');
  if (!secretKey || !webhookSecret || !appBaseUrl) return null;
  return { secretKey, webhookSecret, appBaseUrl };
}
