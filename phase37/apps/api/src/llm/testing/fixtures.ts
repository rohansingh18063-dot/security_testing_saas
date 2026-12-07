import type { HttpClient, HttpRequest, HttpResponse } from '../llm.types';
import type { LlmConfig } from '../llm.config';
import { LlmConfigSchema } from '../llm.config';

// Test-only helpers shared by the llm specs. Everything here is obviously fake: no real keys, hosts or ids.

export const ORG_A = '11111111-1111-4111-8111-111111111111';
export const ORG_B = '33333333-3333-4333-8333-333333333333';
export const USER_1 = '22222222-2222-4222-8222-222222222222';
export const AUDIT_1 = '44444444-4444-4444-8444-444444444444';

const model = (name: string, zdr: boolean) => ({
  name,
  maxContextTokens: 200_000,
  inputPriceMicrosPerMTok: 1_000_000,
  outputPriceMicrosPerMTok: 5_000_000,
  zdrEligible: zdr,
});

/** A config with one provider per policy situation. Model and provider names are placeholders. */
export function testConfig(overrides: Record<string, unknown> = {}): LlmConfig {
  const purposes = ['triage', 'explain', 'correlate', 'narrative', 'module_assist', 'patch'] as const;
  const route = [
    { provider: 'vendor-zdr', model: 'model-zdr' },
    { provider: 'vendor-std', model: 'model-std' },
    { provider: 'vendor-trains', model: 'model-trains' },
    { provider: 'vendor-byok', model: 'model-byok' },
    { provider: 'local-llm', model: 'model-local' },
  ];
  return LlmConfigSchema.parse({
    providers: [
      { id: 'vendor-zdr', kind: 'anthropic', baseUrl: 'https://llm-zdr.invalid', apiKeyEnv: 'TEST_KEY_ZDR', billingTier: 'paid', zdrEligible: true, trainsOnApiData: false, models: [model('model-zdr', true)] },
      { id: 'vendor-std', kind: 'openai_compatible', baseUrl: 'https://llm-std.invalid/v1', apiKeyEnv: 'TEST_KEY_STD', billingTier: 'paid', zdrEligible: false, trainsOnApiData: false, models: [model('model-std', false)] },
      { id: 'vendor-trains', kind: 'openai_compatible', baseUrl: 'https://llm-trains.invalid/v1', apiKeyEnv: 'TEST_KEY_TRAINS', billingTier: 'paid', zdrEligible: false, trainsOnApiData: true, models: [model('model-trains', false)] },
      { id: 'vendor-byok', kind: 'openai_compatible', baseUrl: 'https://llm-byok.invalid/v1', billingTier: 'paid', zdrEligible: false, trainsOnApiData: true, byok: true, models: [model('model-byok', false)] },
      { id: 'local-llm', kind: 'self_hosted', baseUrl: 'http://llm.internal.invalid:8000/v1', billingTier: 'paid', zdrEligible: false, trainsOnApiData: false, allowedOrgIds: [ORG_A], models: [model('model-local', false)] },
    ],
    routing: Object.fromEntries(purposes.map((p) => [p, route])),
    allowedTiers: ['zdr_only', 'standard', 'byok', 'self_hosted'],
    budgetCeilings: { perAuditTokens: 1_000_000, monthlyTokens: 10_000_000, perAuditCostMicros: 50_000_000, monthlyCostMicros: 500_000_000 },
    ...overrides,
  });
}

export interface ScriptedReply {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  throws?: boolean;
}

/** HttpClient that returns scripted replies in order and records every request. Never touches the network. */
export class FakeHttpClient implements HttpClient {
  readonly requests: HttpRequest[] = [];
  constructor(private readonly replies: ScriptedReply[]) {}
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.requests.push(req);
    const r = this.replies.shift() ?? { status: 500, body: '' };
    if (r.throws) throw new Error('socket hang up');
    return { status: r.status ?? 200, headers: r.headers ?? {}, body: r.body ?? '' };
  }
}

/** A tiny well-formed secret-shaped string for tests, assembled at runtime so no literal key sits in the source. */
export function fakeAwsKey(): string {
  return 'AKIA' + 'IOSFODNN7' + 'EXAMPLE';
}
export function fakeGithubToken(): string {
  return 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4';
}
