import { HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  CheckoutRequestSchema,
  computeInvoiceLines,
  periodFor,
  type InvoiceDto,
  type PlanDto,
  type RedirectUrlResponse,
  type SubscriptionDto,
  type UsageSummaryDto,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { isBillingEnabled, readStripeConfig } from './billing.config';
import { PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider';
import { PLAN_COLS, PlanService, toPlanDto, type PlanRow } from './plan.service';
import { UsageService } from './usage.service';

interface SubRow {
  plan_id: string;
  status: SubscriptionDto['status'];
  provider_customer_id: string | null;
  current_period_start: Date | null;
  current_period_end: Date | null;
  cancel_at_period_end: boolean;
}

const notConfigured = (): HttpException =>
  new HttpException({ code: 'billing_not_configured', message: 'The payment provider is not configured' }, HttpStatus.NOT_FOUND);

@Injectable()
export class BillingService {
  constructor(
    private readonly db: DbService,
    private readonly plans: PlanService,
    private readonly usage: UsageService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  listPlans(user: AuthUser): Promise<PlanDto[]> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<PlanRow>(`SELECT ${PLAN_COLS} FROM plans p ORDER BY p.base_cents, p.id`);
      return res.rows.map(toPlanDto);
    });
  }

  getSubscription(user: AuthUser): Promise<SubscriptionDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<SubRow>(
        `SELECT plan_id, status, provider_customer_id, current_period_start, current_period_end, cancel_at_period_end
           FROM org_subscriptions WHERE org_id = $1`,
        [user.orgId],
      );
      const r = res.rows[0];
      return {
        planId: r?.plan_id ?? 'free',
        status: r?.status ?? 'free',
        currentPeriodStart: r?.current_period_start?.toISOString() ?? null,
        currentPeriodEnd: r?.current_period_end?.toISOString() ?? null,
        cancelAtPeriodEnd: r?.cancel_at_period_end ?? false,
        billingEnabled: isBillingEnabled(),
      };
    });
  }

  /**
   * Current UTC month. The lines are an ESTIMATE from our own metering (the UI says so); the provider invoice is the
   * authority once billing is live.
   */
  usageSummary(user: AuthUser, now: Date = new Date()): Promise<UsageSummaryDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const period = periodFor(now);
      const [plan, used] = await Promise.all([
        this.plans.planForOrg(client, user.orgId),
        this.usage.readPeriod(client, user.orgId, period.start),
      ]);
      const { lines, totalCents } = computeInvoiceLines(plan, { auditRuns: used.auditRuns, llmCostMicros: used.llmCostMicros });
      return {
        periodStart: period.start,
        periodEnd: period.end,
        auditRuns: used.auditRuns,
        monitoringRuns: used.monitoringRuns,
        llmCostMicros: used.llmCostMicros,
        includedAuditRuns: plan.includedAuditRuns,
        remainingAuditRuns: Math.max(0, plan.includedAuditRuns - used.auditRuns),
        estimatedLines: lines,
        estimatedTotalCents: totalCents,
      };
    });
  }

  listInvoices(user: AuthUser): Promise<InvoiceDto[]> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<{
        id: string;
        status: InvoiceDto['status'];
        currency: string;
        amount_due_cents: string;
        amount_paid_cents: string;
        period_start: Date | null;
        period_end: Date | null;
        hosted_url: string | null;
        issued_at: Date | null;
      }>(
        `SELECT id, status, currency, amount_due_cents, amount_paid_cents, period_start, period_end, hosted_url, issued_at
           FROM invoices WHERE org_id = $1 ORDER BY issued_at DESC NULLS LAST, id LIMIT 100`,
        [user.orgId],
      );
      return res.rows.map((r) => ({
        id: r.id,
        status: r.status,
        currency: r.currency,
        amountDueCents: Number(r.amount_due_cents),
        amountPaidCents: Number(r.amount_paid_cents),
        periodStart: r.period_start?.toISOString() ?? null,
        periodEnd: r.period_end?.toISOString() ?? null,
        hostedUrl: r.hosted_url,
        issuedAt: r.issued_at?.toISOString() ?? null,
      }));
    });
  }

  /** Owner only (controller). The return URLs come from APP_BASE_URL, never from the request. */
  async createCheckout(user: AuthUser, body: unknown): Promise<RedirectUrlResponse> {
    const parsed = CheckoutRequestSchema.safeParse(body ?? {});
    if (!parsed.success) throw new HttpException({ code: 'invalid_request', message: 'planId is required' }, HttpStatus.BAD_REQUEST);
    const cfg = readStripeConfig();
    if (!this.provider.isConfigured() || !cfg) throw notConfigured();

    const { priceId, customerId } = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const plan = await client.query<{ provider_price_id: string | null }>(
        `SELECT p.provider_price_id FROM plans p WHERE p.id = $1`,
        [parsed.data.planId],
      );
      if (!plan.rows[0]?.provider_price_id) throw new NotFoundException('Plan not found');
      const sub = await client.query<{ provider_customer_id: string | null }>(
        `SELECT provider_customer_id FROM org_subscriptions WHERE org_id = $1`,
        [user.orgId],
      );
      await client.query(
        `INSERT INTO audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
         VALUES ($1, $2, 'user', 'billing.checkout_started', 'organization', $1, $3::jsonb)`,
        [user.orgId, user.userId, JSON.stringify({ planId: parsed.data.planId })],
      );
      return { priceId: plan.rows[0].provider_price_id, customerId: sub.rows[0]?.provider_customer_id ?? null };
    });

    return this.provider.createCheckoutSession({
      orgId: user.orgId,
      existingCustomerId: customerId,
      priceId,
      successUrl: `${cfg.appBaseUrl}/settings/billing?checkout=success`,
      cancelUrl: `${cfg.appBaseUrl}/settings/billing?checkout=cancelled`,
    });
  }

  async createPortal(user: AuthUser): Promise<RedirectUrlResponse> {
    const cfg = readStripeConfig();
    if (!this.provider.isConfigured() || !cfg) throw notConfigured();
    const customerId = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const sub = await client.query<{ provider_customer_id: string | null }>(
        `SELECT provider_customer_id FROM org_subscriptions WHERE org_id = $1`,
        [user.orgId],
      );
      return sub.rows[0]?.provider_customer_id ?? null;
    });
    if (!customerId) throw new NotFoundException('No billing account yet');
    return this.provider.createPortalSession({ customerId, returnUrl: `${cfg.appBaseUrl}/settings/billing` });
  }
}
