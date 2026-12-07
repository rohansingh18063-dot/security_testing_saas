import { SetMetadata } from '@nestjs/common';
import type { WorkerScope as Scope } from './worker-token';

/** Reflector metadata key read by WorkerTokenGuard. */
export const WORKER_SCOPE_KEY = 'worker:scope';

/** Declares which worker token scope a handler or controller accepts. */
export const WorkerScope = (scope: Scope): MethodDecorator & ClassDecorator => SetMetadata(WORKER_SCOPE_KEY, scope);
