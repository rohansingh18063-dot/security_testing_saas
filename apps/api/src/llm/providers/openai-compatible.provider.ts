import { estimateTokens } from '../llm.config';
import type { LlmProviderConfig } from '../llm.config';
import { ProviderError } from '../llm.errors';
import type { HttpClient, LlmProvider, ProviderCompleteRequest, ProviderCompleteResult } from '../llm.types';
import { failureFor, joinUrl, nonNegInt, parseJsonObject, send } from './provider-http';

/**
 * Adapter for OpenAI-style chat completion APIs (OpenAI, and compatible servers). No tools, no streaming, temperature 0.
 * baseUrl convention: includes the version segment, e.g. https://api.example.com/v1, and this adapter appends '/chat/completions'.
 * UNVERIFIED against live APIs (no network calls were allowed while building):
 *  TODO(pin on first install): confirm path, auth header, token-limit parameter name per model (cfg.maxTokensParam),
 *  response field names and refusal representation against current vendor docs; run the conformance suite on recorded responses.
 */
export class OpenAiCompatibleProvider implements LlmProvider {
  readonly id: string;
  constructor(
    protected readonly cfg: LlmProviderConfig,
    protected readonly http: HttpClient,
  ) {
    this.id = cfg.id;
  }

  /** Subclasses (self-hosted) may run without a key. */
  protected requiresKey(): boolean {
    return true;
  }

  async complete(req: ProviderCompleteRequest): Promise<ProviderCompleteResult> {
    if (this.requiresKey() && !req.apiKey) throw new ProviderError('auth', this.id);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (req.apiKey) headers.authorization = `Bearer ${req.apiKey}`;

    const res = await send(this.http, this.id, {
      method: 'POST',
      url: joinUrl(this.cfg.baseUrl, '/chat/completions'),
      headers,
      body: JSON.stringify({
        model: req.model,
        [this.cfg.maxTokensParam]: req.maxOutputTokens,
        temperature: 0,
        stream: false,
        messages: [{ role: 'system', content: req.system }, ...req.messages.map((m) => ({ role: m.role, content: m.content }))],
        // No `tools`, `functions` or `tool_choice`.
      }),
      timeoutMs: req.timeoutMs,
    });
    if (res.status < 200 || res.status >= 300) throw failureFor(this.id, res);

    const body = parseJsonObject(this.id, res.body);
    const choices = body.choices;
    if (!Array.isArray(choices) || choices.length === 0) throw new ProviderError('bad_response', this.id);
    const choice = choices[0] as { message?: { content?: unknown; refusal?: unknown }; finish_reason?: unknown };
    if (choice.finish_reason === 'content_filter') throw new ProviderError('refused', this.id);
    if (typeof choice.message?.refusal === 'string' && choice.message.refusal !== '') throw new ProviderError('refused', this.id);
    const text = choice.message?.content;
    if (typeof text !== 'string' || text.trim() === '') throw new ProviderError('refused', this.id);

    const usage = (body.usage ?? {}) as Record<string, unknown>;
    let inputTokens = nonNegInt(usage.prompt_tokens);
    let outputTokens = nonNegInt(usage.completion_tokens);
    if (inputTokens === undefined || outputTokens === undefined) {
      // Some compatible servers omit usage. Estimate pessimistically (3 chars per token) rather than meter zero.
      if (!this.mayEstimateUsage()) throw new ProviderError('bad_response', this.id);
      inputTokens = estimateTokens(req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0));
      outputTokens = estimateTokens(text.length);
    }
    return { text, usage: { inputTokens, outputTokens } };
  }

  /** Hosted vendors must report usage; only self-hosted servers may fall back to an estimate. */
  protected mayEstimateUsage(): boolean {
    return false;
  }
}
