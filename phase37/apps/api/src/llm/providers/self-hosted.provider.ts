import { OpenAiCompatibleProvider } from './openai-compatible.provider';

/**
 * Customer-controlled endpoint (vLLM, Ollama, ...) speaking the OpenAI chat-completions dialect.
 * The endpoint comes ONLY from operator config (LlmProviderConfig.baseUrl + allowedOrgIds), never from a request or an
 * org setting, so a customer cannot point the API at an internal address (SSRF). The injected HttpClient still must apply
 * the egress rules for this provider (integration note).
 * An API key is optional (many local servers have none). Usage may be estimated when the server omits it.
 * Model quality on this tier is lower than hosted frontier models; the UI says so.
 */
export class SelfHostedProvider extends OpenAiCompatibleProvider {
  protected override requiresKey(): boolean {
    return false;
  }
  protected override mayEstimateUsage(): boolean {
    return true;
  }
}
