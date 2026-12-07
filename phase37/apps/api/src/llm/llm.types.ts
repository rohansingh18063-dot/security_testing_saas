import type { LlmPurpose } from '@audit/shared';

/** All outbound traffic goes through this. No default network implementation ships in this module. */
export interface HttpRequest {
  method: 'POST';
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}
export interface HttpResponse {
  status: number;
  /** Lower-cased header names. */
  headers: Record<string, string>;
  body: string;
}
export interface HttpClient {
  /** Must reject on transport failure and on timeout (adapters map both to ProviderError 'timeout'). */
  request(req: HttpRequest): Promise<HttpResponse>;
}
export const LLM_HTTP_CLIENT = Symbol('LLM_HTTP_CLIENT');

/** Resolves an API key. Implementations must never log or return the key anywhere but to the adapter. */
export interface ApiKeyResolver {
  /** Operator key by env var NAME (never a value in config). Returns null when unset. */
  operatorKey(envName: string): string | null;
  /** Customer key for the BYOK tier by secret-manager reference. Returns null when not found. */
  byokKey(orgId: string, ref: string): Promise<string | null>;
}
export const LLM_KEY_RESOLVER = Symbol('LLM_KEY_RESOLVER');

export interface ProviderCompleteRequest {
  model: string;
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  maxOutputTokens: number;
  apiKey: string | null;
  timeoutMs: number;
  // No `tools` field exists: analysis calls are tool-less by construction (docs/08 section 3.3).
}

export interface ProviderCompleteResult {
  text: string;
  usage: { inputTokens: number; outputTokens: number };
}

export interface LlmProvider {
  /** Matches LlmProviderConfig.id. */
  readonly id: string;
  complete(req: ProviderCompleteRequest): Promise<ProviderCompleteResult>;
}

/** Everything the router knows about one model, from operator config (never code constants). */
export interface ModelRoute {
  providerId: string;
  model: string;
}

export interface Candidate extends ModelRoute {
  maxContextTokens: number;
  inputPriceMicrosPerMTok: number;
  outputPriceMicrosPerMTok: number;
}

export type Purposes = LlmPurpose;

/** Injectable pause so retry/backoff is testable without timers. */
export type Sleep = (ms: number) => Promise<void>;
export const LLM_SLEEP = Symbol('LLM_SLEEP');
