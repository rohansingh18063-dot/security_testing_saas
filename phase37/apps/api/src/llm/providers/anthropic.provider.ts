import type { LlmProviderConfig } from '../llm.config';
import { ProviderError } from '../llm.errors';
import type { HttpClient, LlmProvider, ProviderCompleteRequest, ProviderCompleteResult } from '../llm.types';
import { failureFor, joinUrl, nonNegInt, parseJsonObject, send } from './provider-http';

/**
 * Anthropic Messages API adapter. No tools, no streaming, temperature 0 (repeatable classification, docs/08 section 9).
 * UNVERIFIED against the live API (no network calls were allowed while building):
 *  TODO(pin on first install): confirm endpoint path, the 'anthropic-version' header value, response field names and the
 *  refusal stop reason against the current vendor docs before enabling FEATURE_AI_ENABLED. The conformance suite
 *  (provider-conformance.ts) must pass against recorded real responses.
 */
const ANTHROPIC_VERSION = '2023-06-01'; // TODO(pin on first install): verify this is still the supported version header.

export class AnthropicProvider implements LlmProvider {
  readonly id: string;
  constructor(
    private readonly cfg: LlmProviderConfig,
    private readonly http: HttpClient,
  ) {
    this.id = cfg.id;
  }

  async complete(req: ProviderCompleteRequest): Promise<ProviderCompleteResult> {
    if (!req.apiKey) throw new ProviderError('auth', this.id);
    const res = await send(this.http, this.id, {
      method: 'POST',
      url: joinUrl(this.cfg.baseUrl, '/v1/messages'),
      headers: {
        'content-type': 'application/json',
        'x-api-key': req.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify({
        model: req.model,
        max_tokens: req.maxOutputTokens,
        temperature: 0,
        system: req.system,
        messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
        // No `tools`, no `tool_choice`: analysis calls cannot invoke anything.
      }),
      timeoutMs: req.timeoutMs,
    });
    if (res.status < 200 || res.status >= 300) throw failureFor(this.id, res);

    const body = parseJsonObject(this.id, res.body);
    if (body.stop_reason === 'refusal') throw new ProviderError('refused', this.id);
    const content = body.content;
    if (!Array.isArray(content)) throw new ProviderError('bad_response', this.id);
    const text = content
      .filter((b): b is { type: string; text: string } => typeof b === 'object' && b !== null && (b as { type?: unknown }).type === 'text' && typeof (b as { text?: unknown }).text === 'string')
      .map((b) => b.text)
      .join('');
    if (text.trim() === '') throw new ProviderError('refused', this.id);

    const usage = (body.usage ?? {}) as Record<string, unknown>;
    const inputTokens = nonNegInt(usage.input_tokens);
    const outputTokens = nonNegInt(usage.output_tokens);
    // A reply without usage cannot be metered, so it cannot be accepted (budgets would silently under-count).
    if (inputTokens === undefined || outputTokens === undefined) throw new ProviderError('bad_response', this.id);
    return { text, usage: { inputTokens, outputTokens } };
  }
}
