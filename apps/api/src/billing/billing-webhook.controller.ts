import { Controller, Headers, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { BillingEnabledGuard } from './billing-enabled.guard';
import { BillingWebhookService, type BillingWebhookOutcome } from './billing-webhook.service';

/**
 * Public provider webhook: POST /v1/webhooks/billing. Authentication is the provider's HMAC signature only
 * (no session, so no SessionGuard; @SkipCsrf because no cookie is involved). The signature covers the RAW bytes, so
 * main.ts MUST register, BEFORE the json body parser (same rule as the GitHub webhook):
 *
 *     app.use('/v1/webhooks/billing', express.raw({ type: '*\/*', limit: '1mb' }));
 *
 * Answers 404 feature_disabled while FEATURE_BILLING_ENABLED is off. 200 = handled, duplicate or deliberately
 * ignored; 400 = bad signature (the provider retries only on non-2xx).
 */
@Controller('webhooks/billing')
@SkipCsrf()
@UseGuards(BillingEnabledGuard)
export class BillingWebhookController {
  constructor(private readonly webhook: BillingWebhookService) {}

  @Post()
  @HttpCode(200)
  receive(@Req() req: Request, @Headers('stripe-signature') signature: string | undefined): Promise<BillingWebhookOutcome> {
    return this.webhook.handle(req.body as unknown, signature);
  }
}
