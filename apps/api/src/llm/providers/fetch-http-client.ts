import { Inject, Injectable } from '@nestjs/common';
import { LLM_CONFIG } from '../llm.config';
import type { LlmConfig } from '../llm.config';
import { ProviderError } from '../llm.errors';
import type { HttpClient, HttpRequest, HttpResponse } from '../llm.types';

/**
 * Real HttpClient for the gateway (node fetch). Per-request timeout that aborts the socket, redirects are never followed,
 * egress is limited to the origins of the providers in operator config (LLM_CONFIG_JSON), nothing is logged.
 * Response bodies are capped at 2 MB. A request to any other origin is refused before a socket is opened.
 */
@Injectable()
export class FetchHttpClient implements HttpClient {
  private readonly origins: Set<string>;
  constructor(@Inject(LLM_CONFIG) config: LlmConfig | null) {
    this.origins = new Set();
    for (const p of config?.providers ?? []) {
      try {
        this.origins.add(new URL(p.baseUrl).origin);
      } catch {
        /* schema already validated the URL */
      }
    }
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    let origin: string;
    try {
      origin = new URL(req.url).origin;
    } catch {
      throw new ProviderError('not_wired', 'http-client');
    }
    if (!this.origins.has(origin)) throw new ProviderError('not_wired', 'http-client');
    const res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(req.timeoutMs),
    });
    const text = await res.text();
    if (text.length > 2_000_000) throw new Error('response too large');
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    return { status: res.status, headers, body: text };
  }
}
