import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { mapProviderEvent, type MappedEvent } from './provider-event.mapper';
import { PAYMENT_PROVIDER, WebhookVerificationError, type PaymentProvider } from './payment-provider';

/** Webhook receivers have no user; RLS only needs a UUID-shaped id (same convention as github-support.ts). */
const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

export type BillingWebhookOutcome = { status: 'processed' | 'duplicate' | 'ignored' };

/**
 * Provider webhook handler. Order of operations is deliberate:
 *   1. verify the signature over the RAW body (nothing is parsed or logged before that);
 *   2. map to a few validated facts (anything odd => 'ignored', acknowledged with 2xx so the provider stops retrying);
 *   3. resolve the org (customer id -> org via a SECURITY DEFINER lookup, or our own client_reference_id);
 *   4. in ONE tenant transaction: claim the event id (dedupe) THEN write. A failure rolls the claim back too, so the
 *      provider's retry is processed, and a replay after success is a no-op.
 * Logs carry the event type and outcome only: never ids from the payload, amounts or customer data.
 */
@Injectable()
export class BillingWebhookService {
  private readonly logger = new Logger(BillingWebhookService.name);

  constructor(
    private readonly db: DbService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  async handle(rawBody: unknown, signature: string | undefined): Promise<BillingWebhookOutcome> {
    if (!Buffer.isBuffer(rawBody)) {
      // The raw-body parser was not registered for this route (main.ts note): refuse to process anything.
      throw new HttpException({ code: 'internal', message: 'Webhook body was not raw' }, HttpStatus.INTERNAL_SERVER_ERROR);
    }
    if (!this.provider.isConfigured()) {
      throw new HttpException({ code: 'billing_not_configured', message: 'The payment provider is not configured' }, HttpStatus.NOT_FOUND);
    }
    let ev;
    try {
      ev = this.provider.verifyWebhook(rawBody, signature);
    } catch (e) {
      if (e instanceof WebhookVerificationError) {
        this.logger.warn(`billing webhook rejected: ${e.reason}`);
        throw new BadRequestException('Invalid webhook');
      }
      throw e;
    }

    const mapped = mapProviderEvent(ev);
    if (mapped.kind === 'ignored') return { status: 'ignored' };

    const orgId = await this.resolveOrg(mapped);
    if (!orgId) {
      this.logger.warn(`billing webhook ${ev.type}: no matching organization`);
      return { status: 'ignored' };
    }

    const outcome = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
      const claimed = await client.query<{ first: boolean }>(`SELECT billing_claim_webhook_event($1, $2) AS first`, [
        this.provider.name,
        ev.id,
      ]);
      if (!claimed.rows[0]?.first) return 'duplicate' as const;
      await this.apply(client, orgId, mapped);
      return 'processed' as const;
    });
    this.logger.log(`billing webhook ${ev.type}: ${outcome}`);
    return { status: outcome };
  }

  private async resolveOrg(m: Exclude<MappedEvent, { kind: 'ignored' }>): Promise<string | null> {
    // client_reference_id was set BY US when creating the checkout session and the event is signed, so it is trusted.
    if (m.kind === 'checkout_completed') return m.orgId;
    const res = await this.db.withoutTenant((client) =>
      client.query<{ org: string | null }>(`SELECT billing_resolve_org($1, $2) AS org`, [this.provider.name, m.customerId]),
    );
    return res.rows[0]?.org ?? null;
  }

  private async apply(client: PoolClient, orgId: string, m: Exclude<MappedEvent, { kind: 'ignored' }>): Promise<void> {
    const provider = this.provider.name;
    if (m.kind === 'checkout_completed') {
      // Links the provider customer to the org. The plan itself arrives with customer.subscription.* (single
      // source of truth for plan + period), so nothing about the plan is guessed here.
      await client.query(
        `INSERT INTO org_subscriptions (org_id, provider, provider_customer_id, provider_subscription_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (org_id) DO UPDATE
           SET provider = EXCLUDED.provider,
               provider_customer_id = EXCLUDED.provider_customer_id,
               provider_subscription_id = COALESCE(EXCLUDED.provider_subscription_id, org_subscriptions.provider_subscription_id),
               updated_at = now()`,
        [orgId, provider, m.customerId, m.subscriptionId],
      );
      return;
    }

    if (m.kind === 'subscription') {
      // Unknown price id => keep the current plan (never invent one) but still record status and period.
      const plan = m.priceId
        ? await client.query<{ id: string }>(`SELECT id FROM plans WHERE provider_price_id = $1 LIMIT 1`, [m.priceId])
        : { rows: [] as { id: string }[] };
      const planId = plan.rows[0]?.id ?? null;
      await client.query(
        `INSERT INTO org_subscriptions (org_id, plan_id, status, provider, provider_customer_id, provider_subscription_id,
                                        current_period_start, current_period_end, cancel_at_period_end)
         VALUES ($1, COALESCE($2, 'free'), $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (org_id) DO UPDATE
           SET plan_id = COALESCE($2, org_subscriptions.plan_id),
               status = EXCLUDED.status,
               provider_customer_id = EXCLUDED.provider_customer_id,
               provider_subscription_id = EXCLUDED.provider_subscription_id,
               current_period_start = EXCLUDED.current_period_start,
               current_period_end = EXCLUDED.current_period_end,
               cancel_at_period_end = EXCLUDED.cancel_at_period_end,
               updated_at = now()`,
        [orgId, planId, m.status, provider, m.customerId, m.subscriptionId, m.periodStart, m.periodEnd, m.cancelAtPeriodEnd],
      );
      return;
    }

    // invoice mirror: upsert by (provider, provider_invoice_id). No money is computed here, only copied.
    await client.query(
      `INSERT INTO invoices (org_id, provider, provider_invoice_id, status, currency, amount_due_cents, amount_paid_cents,
                             period_start, period_end, hosted_url, issued_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (provider, provider_invoice_id) DO UPDATE
         SET status = EXCLUDED.status, amount_due_cents = EXCLUDED.amount_due_cents,
             amount_paid_cents = EXCLUDED.amount_paid_cents, period_start = EXCLUDED.period_start,
             period_end = EXCLUDED.period_end, hosted_url = EXCLUDED.hosted_url, issued_at = EXCLUDED.issued_at,
             updated_at = now()
       WHERE invoices.org_id = EXCLUDED.org_id`,
      [orgId, provider, m.invoiceId, m.status, m.currency, m.amountDueCents, m.amountPaidCents, m.periodStart, m.periodEnd, m.hostedUrl, m.issuedAt],
    );
  }
}
