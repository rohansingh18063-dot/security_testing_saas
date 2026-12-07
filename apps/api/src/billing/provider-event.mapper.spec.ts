// Jest. Pure mapping tests.
import { mapProviderEvent } from './provider-event.mapper';

const ev = (type: string, object: Record<string, unknown>) => ({ id: 'evt_1', type, created: 1_700_000_000, object });

describe('mapProviderEvent: subscriptions', () => {
  const sub = {
    id: 'sub_1',
    customer: 'cus_1',
    status: 'active',
    cancel_at_period_end: true,
    current_period_start: 1_700_000_000,
    current_period_end: 1_702_592_000,
    items: { data: [{ price: { id: 'price_team' } }] },
  };

  it('maps status, price, period and cancel flag', () => {
    expect(mapProviderEvent(ev('customer.subscription.updated', sub))).toEqual({
      kind: 'subscription',
      customerId: 'cus_1',
      subscriptionId: 'sub_1',
      status: 'active',
      priceId: 'price_team',
      periodStart: new Date(1_700_000_000_000),
      periodEnd: new Date(1_702_592_000_000),
      cancelAtPeriodEnd: true,
    });
  });

  it('reads the period from the item when the subscription itself has none (newer API versions)', () => {
    const { current_period_start: _s, current_period_end: _e, ...rest } = sub;
    const m = mapProviderEvent(
      ev('customer.subscription.updated', { ...rest, items: { data: [{ price: { id: 'price_team' }, current_period_start: 1_700_000_000, current_period_end: 1_702_592_000 }] } }),
    );
    expect(m).toMatchObject({ kind: 'subscription', periodEnd: new Date(1_702_592_000_000) });
  });

  it('trialing counts as active, unpaid as past_due, and .deleted is always canceled', () => {
    expect(mapProviderEvent(ev('customer.subscription.updated', { ...sub, status: 'trialing' }))).toMatchObject({ status: 'active' });
    expect(mapProviderEvent(ev('customer.subscription.updated', { ...sub, status: 'unpaid' }))).toMatchObject({ status: 'past_due' });
    expect(mapProviderEvent(ev('customer.subscription.deleted', { ...sub, status: 'active' }))).toMatchObject({ status: 'canceled' });
  });

  it('does not guess: incomplete / paused / missing ids are ignored', () => {
    expect(mapProviderEvent(ev('customer.subscription.updated', { ...sub, status: 'incomplete' })).kind).toBe('ignored');
    expect(mapProviderEvent(ev('customer.subscription.updated', { ...sub, status: 'paused' })).kind).toBe('ignored');
    expect(mapProviderEvent(ev('customer.subscription.updated', { ...sub, customer: undefined })).kind).toBe('ignored');
    expect(mapProviderEvent(ev('customer.subscription.trial_will_end', sub)).kind).toBe('ignored');
  });

  it('rejects ids with unexpected characters (never stored)', () => {
    expect(mapProviderEvent(ev('customer.subscription.updated', { ...sub, customer: "cus_1'; DROP TABLE x;--" })).kind).toBe('ignored');
  });
});

describe('mapProviderEvent: invoices', () => {
  const inv = {
    id: 'in_1',
    customer: 'cus_1',
    status: 'paid',
    currency: 'USD',
    amount_due: 2900,
    amount_paid: 2900,
    period_start: 1_700_000_000,
    period_end: 1_702_592_000,
    hosted_invoice_url: 'https://invoice.example.test/i/1',
    created: 1_700_000_500,
  };

  it('copies provider numbers verbatim and lower-cases the currency', () => {
    expect(mapProviderEvent(ev('invoice.paid', inv))).toMatchObject({
      kind: 'invoice',
      invoiceId: 'in_1',
      currency: 'usd',
      amountDueCents: 2900,
      amountPaidCents: 2900,
      hostedUrl: 'https://invoice.example.test/i/1',
    });
  });

  it('drops a non-https hosted url instead of storing it', () => {
    expect(mapProviderEvent(ev('invoice.paid', { ...inv, hosted_invoice_url: 'http://x.test' }))).toMatchObject({ hostedUrl: null });
    expect(mapProviderEvent(ev('invoice.paid', { ...inv, hosted_invoice_url: 'javascript:1' }))).toMatchObject({ hostedUrl: null });
  });

  it.each([
    [{ amount_due: -1 }],
    [{ amount_due: 1.5 }],
    [{ amount_paid: '2900' }],
    [{ status: 'weird' }],
    [{ currency: 'dollars' }],
  ])('ignores an invoice with bad field %j', (patch) => {
    expect(mapProviderEvent(ev('invoice.updated', { ...inv, ...patch })).kind).toBe('ignored');
  });
});

describe('mapProviderEvent: checkout and unknown types', () => {
  it('takes the org from client_reference_id only when it is a UUID', () => {
    const org = '11111111-1111-4111-8111-111111111111';
    expect(mapProviderEvent(ev('checkout.session.completed', { client_reference_id: org, customer: 'cus_1', subscription: 'sub_1' }))).toEqual({
      kind: 'checkout_completed',
      orgId: org,
      customerId: 'cus_1',
      subscriptionId: 'sub_1',
    });
    expect(mapProviderEvent(ev('checkout.session.completed', { client_reference_id: 'not-a-uuid', customer: 'cus_1' })).kind).toBe('ignored');
  });

  it('ignores everything else', () => {
    expect(mapProviderEvent(ev('charge.refunded', {})).kind).toBe('ignored');
  });
});
