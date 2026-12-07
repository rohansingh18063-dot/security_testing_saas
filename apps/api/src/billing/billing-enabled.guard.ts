import { CanActivate, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { isBillingEnabled } from './billing.config';

export const FEATURE_DISABLED_CODE = 'feature_disabled';

/**
 * Gate for every billing route that touches the payment provider (FEATURE_BILLING_ENABLED, default false).
 * 404 rather than 503: the global exception filter only lets the GitHub 503 code through, and 4xx bodies pass.
 * The message is fixed and names no variable or value.
 */
@Injectable()
export class BillingEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!isBillingEnabled()) {
      throw new HttpException(
        { code: FEATURE_DISABLED_CODE, message: 'Billing is not switched on for this deployment' },
        HttpStatus.NOT_FOUND,
      );
    }
    return true;
  }
}
