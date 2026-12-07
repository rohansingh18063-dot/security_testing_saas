import { Body, Controller, Get, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import type { InvoiceDto, PlanDto, RedirectUrlResponse, SubscriptionDto, UsageSummaryDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { BillingEnabledGuard } from './billing-enabled.guard';
import { BillingService } from './billing.service';

/**
 * Session-authenticated billing API under the global /v1 prefix. The global CsrfGuard covers POST.
 * Reads (plans, subscription, usage) work while FEATURE_BILLING_ENABLED is off and say billingEnabled=false so the
 * page can show an honest "billing is not switched on" state. Anything that talks to the provider (checkout, portal,
 * invoices) additionally needs BillingEnabledGuard; money actions need the owner role.
 * Route order: all routes are distinct static paths, nothing parameterised.
 */
@Controller('billing')
@UseGuards(SessionGuard)
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('plans')
  plans(@CurrentUser() user: AuthUser): Promise<PlanDto[]> {
    return this.billing.listPlans(user);
  }

  @Get('subscription')
  @Header('Cache-Control', 'no-store')
  subscription(@CurrentUser() user: AuthUser): Promise<SubscriptionDto> {
    return this.billing.getSubscription(user);
  }

  @Get('usage')
  @Header('Cache-Control', 'no-store')
  usage(@CurrentUser() user: AuthUser): Promise<UsageSummaryDto> {
    return this.billing.usageSummary(user);
  }

  @Get('invoices')
  @UseGuards(BillingEnabledGuard)
  @RequirePermission('org.billing')
  @Header('Cache-Control', 'no-store')
  invoices(@CurrentUser() user: AuthUser): Promise<InvoiceDto[]> {
    return this.billing.listInvoices(user);
  }

  @Post('checkout')
  @UseGuards(BillingEnabledGuard)
  @RequirePermission('org.billing')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  checkout(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<RedirectUrlResponse> {
    return this.billing.createCheckout(user, body);
  }

  @Post('portal')
  @UseGuards(BillingEnabledGuard)
  @RequirePermission('org.billing')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  portal(@CurrentUser() user: AuthUser): Promise<RedirectUrlResponse> {
    return this.billing.createPortal(user);
  }
}
