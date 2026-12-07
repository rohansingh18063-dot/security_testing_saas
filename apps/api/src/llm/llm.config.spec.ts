import { LlmConfigSchema, costMicros, estimateTokens, isAiEnabled, loadLlmConfig } from './llm.config';
import { InMemoryLlmResponseCache, buildCacheKey } from './response-cache';
import { ORG_A, testConfig } from './testing/fixtures';

describe('isAiEnabled', () => {
  it('is on only for the exact string true', () => {
    expect(isAiEnabled({})).toBe(false);
    expect(isAiEnabled({ FEATURE_AI_ENABLED: 'false' })).toBe(false);
    expect(isAiEnabled({ FEATURE_AI_ENABLED: 'TRUE' })).toBe(false);
    expect(isAiEnabled({ FEATURE_AI_ENABLED: '1' })).toBe(false);
    expect(isAiEnabled({ FEATURE_AI_ENABLED: 'true' })).toBe(true);
  });
});

describe('loadLlmConfig', () => {
  it('does not parse anything when the feature is off (a broken config cannot stop the API booting)', () => {
    expect(loadLlmConfig({ FEATURE_AI_ENABLED: 'false', LLM_CONFIG_JSON: '{broken' })).toBeNull();
  });

  it('fails fast when the feature is on and the config is missing or invalid, without echoing the JSON', () => {
    expect(() => loadLlmConfig({ FEATURE_AI_ENABLED: 'true' })).toThrow(/LLM_CONFIG_JSON/);
    let message = '';
    try {
      loadLlmConfig({ FEATURE_AI_ENABLED: 'true', LLM_CONFIG_JSON: '{"providers":[{"secretish":"SHOULD_NOT_APPEAR"}]}' });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/invalid/);
    expect(message).not.toContain('SHOULD_NOT_APPEAR');
  });

  it('accepts the fixture config', () => {
    const json = JSON.stringify(testConfig());
    expect(loadLlmConfig({ FEATURE_AI_ENABLED: 'true', LLM_CONFIG_JSON: json })?.providers).toHaveLength(5);
  });
});

describe('LlmConfigSchema rules', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mutate = (fn: (c: any) => void) => {
    const c = JSON.parse(JSON.stringify(testConfig()));
    fn(c);
    return LlmConfigSchema.safeParse(c);
  };

  it('rejects a free-tier / unattested key', () => {
    expect(mutate((c) => (c.providers[0].billingTier = 'free')).success).toBe(false);
  });
  it('rejects plain http for hosted vendors but allows it for self_hosted', () => {
    expect(mutate((c) => (c.providers[0].baseUrl = 'http://llm-zdr.invalid')).success).toBe(false);
    expect(mutate(() => undefined).success).toBe(true); // fixture self_hosted uses http
  });
  it('requires allowedOrgIds on self_hosted and forbids a byok provider claiming ZDR', () => {
    expect(mutate((c) => delete c.providers[4].allowedOrgIds).success).toBe(false);
    expect(mutate((c) => (c.providers[3].zdrEligible = true)).success).toBe(false);
  });
  it('requires the trains-on-data fact to be stated, and a price for every model', () => {
    expect(mutate((c) => delete c.providers[0].trainsOnApiData).success).toBe(false);
    expect(mutate((c) => delete c.providers[0].models[0].inputPriceMicrosPerMTok).success).toBe(false);
  });
  it('rejects routing that names an unknown provider or model, and a purpose with no route', () => {
    expect(mutate((c) => (c.routing.triage[0].provider = 'nope')).success).toBe(false);
    expect(mutate((c) => (c.routing.triage[0].model = 'nope')).success).toBe(false);
    expect(mutate((c) => delete c.routing.patch).success).toBe(false);
  });
  it('rejects a key VALUE where only an env var name is allowed', () => {
    expect(mutate((c) => (c.providers[0].apiKeyEnv = 'sk-live-abc123')).success).toBe(false);
  });
  it('has no unlimited budget: ceilings are required', () => {
    expect(mutate((c) => delete c.budgetCeilings).success).toBe(false);
  });
});

describe('cost helpers', () => {
  it('rounds up so metering never under-counts, and estimates pessimistically', () => {
    expect(costMicros(1, 1_000_000)).toBe(1);
    expect(costMicros(1_000_000, 3_000_000)).toBe(3_000_000);
    expect(costMicros(0, 5_000_000)).toBe(0);
    expect(estimateTokens(10)).toBe(4);
  });
});

describe('response cache', () => {
  const key = (over: Record<string, unknown> = {}) =>
    buildCacheKey({ orgId: ORG_A, tier: 'zdr_only', purpose: 'triage', providerId: 'p', model: 'm', maxOutputTokens: 100, system: 's', messages: [{ role: 'user', content: 'hello' }], ...over });

  it('keys differ per org, tier, model, system and content (no cross-tenant hits)', () => {
    const base = key();
    expect(key({ orgId: '33333333-3333-4333-8333-333333333333' })).not.toBe(base);
    expect(key({ tier: 'standard' })).not.toBe(base);
    expect(key({ model: 'm2' })).not.toBe(base);
    expect(key({ system: 's2' })).not.toBe(base);
    expect(key({ messages: [{ role: 'user', content: 'hello!' }] })).not.toBe(base);
    expect(key()).toBe(base);
  });

  it('field boundaries cannot be shifted to forge a collision', () => {
    expect(key({ system: 'ab', messages: [{ role: 'user', content: 'c' }] })).not.toBe(key({ system: 'a', messages: [{ role: 'user', content: 'bc' }] }));
  });

  it('expires entries and evicts the oldest beyond maxEntries', () => {
    let now = 1_000;
    const c = new InMemoryLlmResponseCache(500, 2, () => now);
    const v = (t: string) => ({ text: t, model: 'm', providerId: 'p' });
    c.set('a', v('A'));
    c.set('b', v('B'));
    c.set('c', v('C')); // evicts a
    expect(c.get('a')).toBeUndefined();
    expect(c.get('b')?.text).toBe('B');
    now += 600;
    expect(c.get('b')).toBeUndefined(); // expired
  });

  it('is a no-op when ttl or size is zero', () => {
    const c = new InMemoryLlmResponseCache(0, 10);
    c.set('a', { text: 'A', model: 'm', providerId: 'p' });
    expect(c.get('a')).toBeUndefined();
  });
});
