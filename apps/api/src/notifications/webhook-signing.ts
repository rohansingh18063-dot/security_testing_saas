import { createHmac, timingSafeEqual } from 'node:crypto';
import { WEBHOOK_TOLERANCE_SECONDS } from '@audit/shared';

/**
 * Outbound webhook signature, documented for receivers:
 *   X-Audit-Signature: t=<unix seconds>,v1=<hex>
 *   v1 = HMAC-SHA256(secret, `${t}.${rawBody}`)
 * The timestamp is inside the MAC so a captured request cannot be replayed outside the tolerance window.
 * The secret is the per-destination signing secret; it is never part of the payload or any log line.
 */
export function signWebhook(secret: string, rawBody: string, timestampSeconds: number): string {
  const mac = createHmac('sha256', secret).update(`${timestampSeconds}.`).update(rawBody, 'utf8').digest('hex');
  return `t=${timestampSeconds},v1=${mac}`;
}

/** Reference verifier (what a receiver does). Used by tests and by the docs example. */
export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  header: string | undefined,
  nowSeconds: number,
  toleranceSeconds: number = WEBHOOK_TOLERANCE_SECONDS,
): boolean {
  if (!header) return false;
  let t: string | undefined;
  let v1: string | undefined;
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 't') t = v;
    if (k === 'v1') v1 = v;
  }
  if (!t || !/^\d{1,12}$/.test(t) || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false;
  const expected = createHmac('sha256', secret).update(`${t}.`).update(rawBody, 'utf8').digest();
  const got = Buffer.from(v1, 'hex');
  const macOk = got.length === expected.length && timingSafeEqual(got, expected);
  return macOk && Math.abs(nowSeconds - Number(t)) <= toleranceSeconds;
}
