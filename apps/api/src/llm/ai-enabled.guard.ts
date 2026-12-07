import { CanActivate, Injectable } from '@nestjs/common';
import { isAiEnabled } from './llm.config';
import { AiDisabledException } from './llm.errors';

/**
 * Makes every AI route answer 503 { error: { code: 'ai_disabled' } } while FEATURE_AI_ENABLED is not exactly 'true'.
 * Put it FIRST in @UseGuards so nothing else (session lookup, DB) runs for a disabled feature.
 * The global exception filter must let this 503 code through (one-line allowlist, see integration note); otherwise a 5xx
 * is flattened to internal_error. The message is fixed and names no variable.
 */
@Injectable()
export class AiEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!isAiEnabled()) throw new AiDisabledException();
    return true;
  }
}
