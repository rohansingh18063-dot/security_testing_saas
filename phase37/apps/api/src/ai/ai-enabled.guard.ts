import { CanActivate, ConflictException, Injectable } from '@nestjs/common';
import { AI_DISABLED_MESSAGE, isAiEnabled } from './ai-flags';

/**
 * Blocks every AI route that would START model work (on-demand explain, internal worker routes) while
 * FEATURE_AI_ENABLED is off. Read routes are NOT guarded: stored annotations stay readable, and the read routes
 * report availability honestly instead of failing.
 * 409 with a stable code lets the worker stop cleanly instead of retrying.
 */
@Injectable()
export class AiEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!isAiEnabled()) {
      throw new ConflictException({ code: 'ai_disabled', message: AI_DISABLED_MESSAGE });
    }
    return true;
  }
}
