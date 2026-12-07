import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { ResidencyService } from './residency.service';

/**
 * Route guard: refuses a session request for an org whose data region is not this deployment's (403 wrong_region).
 * Place it AFTER SessionGuard (it reads the AuthUser that SessionGuard attaches). A no-op while RESIDENCY_ENFORCEMENT is
 * 'record_only'. Apply it to routes that read or write customer data; NOT to login, health or the residency page itself
 * (an owner must still be able to see why a request is refused).
 */
@Injectable()
export class ResidencyGuard implements CanActivate {
  constructor(private readonly residency: ResidencyService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.residency.config.enforcement !== 'enforced') return true;
    const user = ctx.switchToHttp().getRequest<AuthenticatedRequest>().authUser;
    if (!user) throw new UnauthorizedException('Authentication required'); // wrong guard order: fail closed
    await this.residency.assertServedHere(user.orgId);
    return true;
  }
}
