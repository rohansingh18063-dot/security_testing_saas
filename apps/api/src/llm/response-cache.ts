import { createHash } from 'node:crypto';

/**
 * Response cache keyed by content hash. Because replies are derived from customer code, the cache:
 *  - lives in process memory only (never written to disk or the database),
 *  - is keyed by org (one tenant can never read another's entry: the org id is part of the hashed key),
 *  - expires entries (TTL) and is size-bounded,
 *  - stores the reply text of the REDACTED prompt only.
 * It is per API instance, which is acceptable: a miss only costs a call.
 * TODO(pin on first install): a shared Redis-backed implementation of LlmResponseCache can replace this one; the same
 * rules apply (encrypt at rest, TTL, org-scoped keys). Not built here: no Redis calls were allowed.
 */
export interface CachedReply {
  text: string;
  model: string;
  providerId: string;
}

export interface LlmResponseCache {
  get(key: string): CachedReply | undefined;
  set(key: string, value: CachedReply): void;
}
export const LLM_RESPONSE_CACHE = Symbol('LLM_RESPONSE_CACHE');

/**
 * Cache key over everything that can change the answer. The hash input is length-prefixed per field so two different
 * field splits can never produce the same byte string.
 */
export function buildCacheKey(parts: {
  orgId: string;
  tier: string;
  purpose: string;
  providerId: string;
  model: string;
  maxOutputTokens: number;
  system: string;
  messages: { role: string; content: string }[];
}): string {
  const h = createHash('sha256');
  const field = (s: string): void => {
    h.update(String(Buffer.byteLength(s)));
    h.update(':');
    h.update(s);
  };
  field(parts.orgId);
  field(parts.tier);
  field(parts.purpose);
  field(parts.providerId);
  field(parts.model);
  field(String(parts.maxOutputTokens));
  field(parts.system);
  for (const m of parts.messages) {
    field(m.role);
    field(m.content);
  }
  return h.digest('hex');
}

/** Hash of the redacted payload for llm_calls.prompt_hash (same inputs minus provider/model, so it is stable across routing). */
export function buildPromptHash(system: string, messages: { role: string; content: string }[]): string {
  const h = createHash('sha256');
  const field = (s: string): void => {
    h.update(String(Buffer.byteLength(s)));
    h.update(':');
    h.update(s);
  };
  field(system);
  for (const m of messages) {
    field(m.role);
    field(m.content);
  }
  return h.digest('hex');
}

export class InMemoryLlmResponseCache implements LlmResponseCache {
  private readonly map = new Map<string, { value: CachedReply; expiresAt: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): CachedReply | undefined {
    if (this.ttlMs <= 0 || this.maxEntries <= 0) return undefined;
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= this.now()) {
      this.map.delete(key);
      return undefined;
    }
    // Refresh recency (Map keeps insertion order, so delete + set moves it to the end).
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }

  set(key: string, value: CachedReply): void {
    if (this.ttlMs <= 0 || this.maxEntries <= 0) return;
    this.map.delete(key);
    this.map.set(key, { value, expiresAt: this.now() + this.ttlMs });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }
}
