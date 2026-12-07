import { CanActivate, ExecutionContext, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { SandboxGateService } from './sandbox-gate.service';

/**
 * Guard for every route that can cause customer code to run (request-run). Must run AFTER SessionGuard.
 * The response says which part of the gate is closed in plain language but never reveals other tenants' state.
 * NOT APPROVED TO RUN CUSTOMER CODE until gate G4 passes: this guard is one of four independent layers
 * (guard, service re-check, internal claim re-check, worker env check).
 */
@Injectable()
export class SandboxGateGuard implements CanActivate {
  constructor(private readonly gate: SandboxGateService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.authUser;
    if (!user) throw new ForbiddenException('Sign in required'); // fail closed if SessionGuard did not run
    let status;
    try {
      status = await this.gate.status(user.orgId, user.userId);
    } catch {
      throw new ForbiddenException('Mode B is not available right now.');
    }
    // Platform flag off: the feature does not exist right now (503); the other closed parts are permission refusals (403).
    if (!status.flagEnabled) throw new ServiceUnavailableException({ code: 'mode_b_disabled', message: status.reason });
    if (!status.allowed) throw new ForbiddenException(status.reason);
    return true;
  }
}
