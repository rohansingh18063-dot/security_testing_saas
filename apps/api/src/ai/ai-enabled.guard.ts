import { CanActivate, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AI_DISABLED_MESSAGE, isAiEnabled } from './ai-flags';

/**
 * Blocks every AI route that would START model work (on-demand explain, internal worker routes) while
 * FEATURE_AI_ENABLED is off. Read routes are NOT guarded: stored annotations stay readable, and the read routes
 * report availability honestly instead of failing.
 * 409 with a stable code lets the worker stop cleanly instead of retrying (worker routes only).
 */
@Injectable()
export class AiWorkerEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!isAiEnabled()) {
      throw new ConflictException({ code: 'ai_disabled', message: AI_DISABLED_MESSAGE });
    }
    return true;
  }
}

/**
 * Customer-facing AI routes: 503 ai_disabled while the flag is off (the web shows "AI features are switched off").
 * Internal worker routes use AiWorkerEnabledGuard (409), which the worker treats as a clean, final stop.
 */
@Injectable()
export class AiEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!isAiEnabled()) {
      throw new ServiceUnavailableException({ code: 'ai_disabled', message: AI_DISABLED_MESSAGE });
    }
    return true;
  }
}
