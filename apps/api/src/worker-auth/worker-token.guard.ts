import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WORKER_SCOPE_KEY } from './worker-scope.decorator';
import { InvalidWorkerTokenError, verifyWorkerToken } from './worker-token';
import type { WorkerScope, WorkerTokenPayload } from './worker-token';

export const WORKER_TOKEN_HEADER = 'x-worker-token';

/** Request shape after the guard ran. */
export type WorkerRequest = { headers: Record<string, string | string[] | undefined>; worker?: WorkerTokenPayload };

/**
 * Authenticates audit-worker calls (no user session). The handler must declare @WorkerScope(...);
 * a missing declaration is a programming error and fails closed.
 */
@Injectable()
export class WorkerTokenGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const scope = this.reflector.getAllAndOverride<WorkerScope | undefined>(WORKER_SCOPE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!scope) throw new Error('WorkerTokenGuard used on a route without @WorkerScope');

    const req = context.switchToHttp().getRequest<WorkerRequest>();
    const raw = req.headers[WORKER_TOKEN_HEADER];
    const header = Array.isArray(raw) ? raw[0] : raw;
    try {
      req.worker = verifyWorkerToken(typeof header === 'string' ? header : '', { scope });
    } catch (err) {
      if (err instanceof InvalidWorkerTokenError) throw new UnauthorizedException('Invalid or expired worker token');
      throw err; // e.g. missing WORKER_TOKEN_SECRET: a server fault
    }
    return true;
  }
}
