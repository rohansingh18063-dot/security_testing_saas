import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { FinishHooksModule } from '../audits/finish-hooks/finish-hooks.module';
import { DbModule } from '../db/db.module';
import { AuditUsageHook } from './audit-usage.hook';
import { BillingWebhookController } from './billing-webhook.controller';
import { BillingWebhookService } from './billing-webhook.service';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { PAYMENT_PROVIDER, PROVIDER_HTTP_CLIENT } from './payment-provider';
import { PlanService } from './plan.service';
import { FetchProviderHttpClient, StripeProvider } from './stripe.provider';
import { UsageService } from './usage.service';

/**
 * Usage metering, plans, read-only invoice mirror, Stripe adapter (unconfigured by default).
 * Exports UsageService (LLM gateway calls usage.record for 'llm_cost_micros') and PlanService
 * (assertAuditRunAllowed for AuditsService.create; monitoring reads plan limits).
 * FinishHooksModule is @Global and exports AuditFinishHooksRegistry; importing it here is redundant but explicit.
 */
@Module({
  imports: [DbModule, AuthModule, FinishHooksModule],
  controllers: [BillingController, BillingWebhookController],
  providers: [
    UsageService,
    PlanService,
    BillingService,
    BillingWebhookService,
    AuditUsageHook,
    { provide: PROVIDER_HTTP_CLIENT, useClass: FetchProviderHttpClient },
    { provide: PAYMENT_PROVIDER, useClass: StripeProvider },
  ],
  exports: [UsageService, PlanService],
})
export class BillingModule {}
