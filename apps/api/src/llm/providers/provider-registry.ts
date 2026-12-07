import type { LlmConfig } from '../llm.config';
import type { HttpClient, LlmProvider } from '../llm.types';
import { AnthropicProvider } from './anthropic.provider';
import { OpenAiCompatibleProvider } from './openai-compatible.provider';
import { SelfHostedProvider } from './self-hosted.provider';

/** Builds one adapter per configured provider. Adding a provider kind = a new adapter + the conformance suite. */
export function buildProviders(config: LlmConfig, http: HttpClient): Map<string, LlmProvider> {
  const out = new Map<string, LlmProvider>();
  for (const p of config.providers) {
    switch (p.kind) {
      case 'anthropic':
        out.set(p.id, new AnthropicProvider(p, http));
        break;
      case 'openai_compatible':
        out.set(p.id, new OpenAiCompatibleProvider(p, http));
        break;
      case 'self_hosted':
        out.set(p.id, new SelfHostedProvider(p, http));
        break;
    }
  }
  return out;
}
