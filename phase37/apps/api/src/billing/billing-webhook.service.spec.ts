// Jest. DbService and the provider are fakes; nothing real is touched.
import { BadRequestException, HttpException } from '@nestjs/common';
import { BillingWebhookService } from './billing-webhook.service';
import { WebhookVerificationError, type PaymentProvider, type ProviderEvent } from './payment-provider';

const ORG = '11111111-1111-4111-8111-111111111111';

function setup(opts: { event?: ProviderEvent; verifyError?: Error; configured?: boolean; firstSeen?: boolean; orgForCustomer?: string | null } = {}) {
  const sqls: string[] = [];
  const tenantQuery = jest.fn(async (sql: string) => {
    sqls.push(sql);
    if (sql.includes('billing_claim_webhook_event')) return { rows: [{ first: opts.firstSeen ?? true }] };
    return { rows: [] };
  });
  const noTenantQuery = jest.fn(async () => ({ rows: [{ org: opts.orgForCustomer === undefined ? ORG : opts.orgForCustomer }] }));
  const db = {
    withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query: tenantQuery })),
    withoutTenant: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn({ query: noTenantQuery })),
  };
  const provider: PaymentProvider = {
    name: 'stripe',
    isConfigured: () => opts.configured ?? true,
    createCheckoutSession: jest.fn(),
    createPortalSession: jest.fn(),
    verifyWebhook: jest.fn(() => {
      if (opts.verifyError) throw opts.verifyError;
      return opts.event ?? paid;
    }),
  };
  return { svc: new BillingWebhookService(db as never, provider), db, provider, sqls, tenantQuery };
}

const paid: ProviderEvent = {
  id: 'evt_1',
  type: 'invoice.paid',
  created: 1,
  object: { id: 'in_1', customer: 'cus_1', status: 'paid', currency: 'usd', amount_due: 100, amount_paid: 100 },
};

describe('BillingWebhookService', () => {
  it('rejects a non-raw body with 500 and does nothing else (raw-body parser missing)', async () => {
    const { svc, provider, db } = setup();
    await expect(svc.handle({ parsed: 'json' }, 'sig')).rejects.toBeInstanceOf(HttpException);
    expect(provider.verifyWebhook).not.toHaveBeenCalled();
    expect(db.withTenant).not.toHaveBeenCalled();
  });

  it('a bad signature is a 400 and touches no database', async () => {
    const { svc, db } = setup({ verifyError: new WebhookVerificationError('signature_mismatch') });
    await expect(svc.handle(Buffer.from('{}'), 'sig')).rejects.toBeInstanceOf(BadRequestException);
    expect(db.withTenant).not.toHaveBeenCalled();
    expect(db.withoutTenant).not.toHaveBeenCalled();
  });

  it('unconfigured provider answers 404 before reading the signature', async () => {
    const { svc, provider } = setup({ configured: false });
    await expect(svc.handle(Buffer.from('{}'), 'sig')).rejects.toMatchObject({ status: 404 });
    expect(provider.verifyWebhook).not.toHaveBeenCalled();
  });

  it('first delivery: claims the event id THEN writes the invoice, in one tenant transaction', async () => {
    const { svc, db, sqls } = setup();
    await expect(svc.handle(Buffer.from('{}'), 'sig')).resolves.toEqual({ status: 'processed' });
    expect(db.withTenant).toHaveBeenCalledTimes(1);
    expect(sqls[0]).toContain('billing_claim_webhook_event');
    expect(sqls[1]).toContain('INSERT INTO invoices');
  });

  it('replayed delivery: claim says not-first, so NOTHING is written', async () => {
    const { svc, sqls } = setup({ firstSeen: false });
    await expect(svc.handle(Buffer.from('{}'), 'sig')).resolves.toEqual({ status: 'duplicate' });
    expect(sqls).toHaveLength(1);
  });

  it('unknown customer: acknowledged as ignored, no tenant transaction', async () => {
    const { svc, db } = setup({ orgForCustomer: null });
    await expect(svc.handle(Buffer.from('{}'), 'sig')).resolves.toEqual({ status: 'ignored' });
    expect(db.withTenant).not.toHaveBeenCalled();
  });

  it('an unhandled event type is ignored without any database access', async () => {
    const { svc, db } = setup({ event: { id: 'evt_2', type: 'charge.refunded', created: 1, object: {} } });
    await expect(svc.handle(Buffer.from('{}'), 'sig')).resolves.toEqual({ status: 'ignored' });
    expect(db.withTenant).not.toHaveBeenCalled();
    expect(db.withoutTenant).not.toHaveBeenCalled();
  });

  it('checkout.session.completed uses our own client_reference_id and never the customer lookup', async () => {
    const { svc, db, sqls } = setup({
      event: { id: 'evt_3', type: 'checkout.session.completed', created: 1, object: { client_reference_id: ORG, customer: 'cus_9', subscription: 'sub_9' } },
    });
    await svc.handle(Buffer.from('{}'), 'sig');
    expect(db.withoutTenant).not.toHaveBeenCalled();
    expect(sqls[1]).toContain('INSERT INTO org_subscriptions');
  });

  it('a write failure propagates (the transaction rolls back the claim, so the provider retry is processed)', async () => {
    const { svc, tenantQuery } = setup();
    tenantQuery.mockImplementationOnce(async () => ({ rows: [{ first: true }] })).mockImplementationOnce(async () => {
      throw new Error('db down');
    });
    await expect(svc.handle(Buffer.from('{}'), 'sig')).rejects.toThrow('db down');
  });
});
