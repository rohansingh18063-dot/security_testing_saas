import type { ProviderEvent } from './payment-provider';

/**
 * Pure mapping from a VERIFIED provider event to the few facts we mirror. Everything is read defensively: a field
 * with the wrong type makes the event 'ignored' (acknowledged, nothing written), never a partial write.
 * Event and field names follow Stripe's public webhook schema.
 * TODO(pin on first install): confirm field names against the pinned Stripe API version; in recent API versions
 * current_period_start/end moved from the subscription to its items, so both locations are read.
 */
export type MappedEvent =
  | {
      kind: 'subscription';
      customerId: string;
      subscriptionId: string;
      status: 'active' | 'past_due' | 'canceled';
      priceId: string | null;
      periodStart: Date | null;
      periodEnd: Date | null;
      cancelAtPeriodEnd: boolean;
    }
  | {
      kind: 'invoice';
      customerId: string;
      invoiceId: string;
      status: 'draft' | 'open' | 'paid' | 'void' | 'uncollectible';
      currency: string;
      amountDueCents: number;
      amountPaidCents: number;
      periodStart: Date | null;
      periodEnd: Date | null;
      hostedUrl: string | null;
      issuedAt: Date | null;
    }
  | { kind: 'checkout_completed'; orgId: string; customerId: string; subscriptionId: string | null }
  | { kind: 'ignored'; reason: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_RE = /^[A-Za-z0-9_]{1,200}$/;

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const providerId = (v: unknown): string | null => {
  // Expanded objects ({id}) are accepted as well as bare ids.
  const raw = typeof v === 'object' && v !== null ? (v as { id?: unknown }).id : v;
  const s = str(raw);
  return s && ID_RE.test(s) ? s : null;
};
const nonNegInt = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
const unixToDate = (v: unknown): Date | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? new Date(v * 1000) : null);

const SUB_STATUS: Record<string, 'active' | 'past_due' | 'canceled' | undefined> = {
  active: 'active',
  trialing: 'active',
  past_due: 'past_due',
  unpaid: 'past_due',
  canceled: 'canceled',
  incomplete_expired: 'canceled',
  // 'incomplete' and 'paused' are deliberately unmapped: we do not guess a state.
};
const INVOICE_STATUS = new Set(['draft', 'open', 'paid', 'void', 'uncollectible']);

export function mapProviderEvent(ev: ProviderEvent): MappedEvent {
  const o = ev.object;
  if (ev.type.startsWith('customer.subscription.')) {
    if (!['created', 'updated', 'deleted'].includes(ev.type.slice('customer.subscription.'.length))) {
      return { kind: 'ignored', reason: 'unhandled_type' };
    }
    const customerId = providerId(o.customer);
    const subscriptionId = providerId(o.id);
    const status = SUB_STATUS[String(o.status)];
    if (!customerId || !subscriptionId || !status) return { kind: 'ignored', reason: 'unmapped_subscription' };
    const item = ((o.items as { data?: unknown[] } | undefined)?.data?.[0] ?? {}) as Record<string, unknown>;
    const price = (item.price ?? {}) as Record<string, unknown>;
    return {
      kind: 'subscription',
      customerId,
      subscriptionId,
      status: ev.type.endsWith('.deleted') ? 'canceled' : status,
      priceId: providerId(price.id),
      periodStart: unixToDate(o.current_period_start) ?? unixToDate(item.current_period_start),
      periodEnd: unixToDate(o.current_period_end) ?? unixToDate(item.current_period_end),
      cancelAtPeriodEnd: o.cancel_at_period_end === true,
    };
  }

  if (ev.type.startsWith('invoice.')) {
    const customerId = providerId(o.customer);
    const invoiceId = providerId(o.id);
    const status = String(o.status);
    const due = nonNegInt(o.amount_due);
    const paid = nonNegInt(o.amount_paid);
    const currency = str(o.currency)?.toLowerCase();
    if (!customerId || !invoiceId || !INVOICE_STATUS.has(status) || due === null || paid === null || !currency || !/^[a-z]{3}$/.test(currency)) {
      return { kind: 'ignored', reason: 'unmapped_invoice' };
    }
    const hosted = str(o.hosted_invoice_url);
    return {
      kind: 'invoice',
      customerId,
      invoiceId,
      status: status as 'draft' | 'open' | 'paid' | 'void' | 'uncollectible',
      currency,
      amountDueCents: due,
      amountPaidCents: paid,
      periodStart: unixToDate(o.period_start),
      periodEnd: unixToDate(o.period_end),
      // Only https links to the provider's hosted page are stored (DB CHECK repeats this).
      hostedUrl: hosted && hosted.startsWith('https://') && hosted.length <= 1000 ? hosted : null,
      issuedAt: unixToDate(o.created),
    };
  }

  if (ev.type === 'checkout.session.completed') {
    const orgId = str(o.client_reference_id);
    const customerId = providerId(o.customer);
    if (!orgId || !UUID_RE.test(orgId) || !customerId) return { kind: 'ignored', reason: 'unmapped_checkout' };
    return { kind: 'checkout_completed', orgId, customerId, subscriptionId: providerId(o.subscription) };
  }

  return { kind: 'ignored', reason: 'unhandled_type' };
}
