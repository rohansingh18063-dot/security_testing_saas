import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { LLM_CONFIG, isAiEnabled } from '../llm/llm.config';
import type { LlmConfig } from '../llm/llm.config';
import { AiSettingsService } from '../llm/ai-settings.service';
import { resolveCandidates } from '../llm/tier-policy';
import type { AiPolicyPort } from './ai-triage.hook';

/**
 * Real AI_POLICY_PORT binding. Answers "may an ai-triage job be enqueued for this org right now?" with the SAME pure
 * decision the gateway applies (resolveCandidates: org opt-in in org_ai_settings, legacy org_policies switch, policy tier,
 * standard-terms acceptance, a provider that satisfies the tier). State is read through AiSettingsService.loadGatewayState,
 * i.e. DbService.withTenant with bound parameters, on its own connection (the finish hook's client is left untouched).
 * Fails closed: any error (flag off, config missing, DB error) means "not allowed", so nothing is enqueued and no content
 * can leave. The gateway keeps its own block as defence in depth. This reads settings only; it never changes any result.
 */
@Injectable()
export class AiPolicyAdapter implements AiPolicyPort {
  private readonly logger = new Logger(AiPolicyAdapter.name);

  constructor(
    private readonly settings: AiSettingsService,
    @Inject(LLM_CONFIG) private readonly config: LlmConfig | null,
  ) {}

  async isAiAllowed(_client: PoolClient, orgId: string): Promise<boolean> {
    if (!isAiEnabled() || !this.config) return false;
    try {
      const state = await this.settings.loadGatewayState(orgId);
      return resolveCandidates(state.policy, 'triage', this.config).ok;
    } catch {
      this.logger.warn(`ai policy pre-check failed, treating as not allowed (org ${orgId})`);
      return false;
    }
  }
}
