import { LLM_POLICY_TIERS, LLM_PURPOSES } from '@audit/shared';
import { z } from 'zod';

/**
 * Master switch. Plain function reading the environment at call time (same pattern as github.config.ts), so tests and
 * late env loading work. ONLY the exact string 'true' turns AI on; anything else, including unset, is off.
 */
export function isAiEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FEATURE_AI_ENABLED === 'true';
}

/**
 * Operator configuration (LLM_CONFIG_JSON). It holds NO secrets: keys are referenced by environment variable NAME.
 * Model names and prices are configuration, never code constants (docs/08 header): re-verify against vendor docs before
 * launch and on every price change.
 */
const ModelSchema = z
  .object({
    name: z.string().min(1).max(200),
    maxContextTokens: z.number().int().min(1_000).max(5_000_000),
    // Micro-currency units per MILLION tokens (1_000_000 micros = 1 currency unit). TODO(pin on first install): fill from
    // the vendor price page on the day of launch; the gateway refuses to start without a price for every model.
    inputPriceMicrosPerMTok: z.number().int().min(0),
    outputPriceMicrosPerMTok: z.number().int().min(0),
    /** The ZDR agreement covers this model (some model families need standard retention: docs/08 section 8). */
    zdrEligible: z.boolean(),
  })
  .strict();

const ProviderSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
    kind: z.enum(['anthropic', 'openai_compatible', 'self_hosted']),
    baseUrl: z.string().url().max(300),
    /** NAME of the env var holding the operator API key. Optional for self_hosted and for byok-only providers. */
    apiKeyEnv: z.string().regex(/^[A-Z][A-Z0-9_]{2,63}$/).optional(),
    /** Operator attests the key is a PAID API key. Free and consumer tiers are rejected at config time (docs/08 section 8). */
    billingTier: z.literal('paid'),
    /** The operator holds a zero-data-retention agreement with this vendor. */
    zdrEligible: z.boolean(),
    /** The vendor may train on API data. No default: the operator must state it. */
    trainsOnApiData: z.boolean(),
    /** Usable only by the BYOK tier, with the customer's key. */
    byok: z.boolean().default(false),
    /** Required for self_hosted: the orgs whose own endpoint this is. Endpoints are operator config, never request input. */
    allowedOrgIds: z.array(z.string().uuid()).max(1000).optional(),
    /** OpenAI-style APIs differ across models ('max_tokens' vs 'max_completion_tokens'). TODO(pin on first install): verify per model. */
    maxTokensParam: z.enum(['max_tokens', 'max_completion_tokens']).default('max_tokens'),
    /** ISO date the operator last verified this vendor's retention terms; shown to owners as a sub-processor fact. */
    termsVerifiedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    models: z.array(ModelSchema).min(1).max(50),
  })
  .strict();

const RouteSchema = z.object({ provider: z.string(), model: z.string() }).strict();

export const LlmConfigSchema = z
  .object({
    providers: z.array(ProviderSchema).min(1).max(20),
    /** Ordered candidates per purpose. Fallback only walks this list, and only through candidates the org tier allows. */
    routing: z.record(z.enum(LLM_PURPOSES), z.array(RouteSchema).min(1).max(10)),
    /** zdr_only is always allowed. byok and self_hosted are usable only when listed here. */
    allowedTiers: z.array(z.enum(LLM_POLICY_TIERS)).min(1).default(['zdr_only', 'standard']),
    /** Hard ceiling an owner can set budgets to, and the values used for new orgs. No "unlimited". */
    budgetCeilings: z
      .object({
        perAuditTokens: z.number().int().min(1_000),
        monthlyTokens: z.number().int().min(1_000),
        perAuditCostMicros: z.number().int().min(0),
        monthlyCostMicros: z.number().int().min(0),
      })
      .strict(),
    cache: z
      .object({
        ttlSeconds: z.number().int().min(0).max(86_400).default(3_600),
        maxEntries: z.number().int().min(0).max(10_000).default(500),
      })
      .strict()
      .default({}),
    requestTimeoutMs: z.number().int().min(1_000).max(300_000).default(60_000),
    maxAttemptsPerCandidate: z.number().int().min(1).max(3).default(2),
    /** Largest accepted payload (redacted) in estimated tokens. Above this the call is refused, never truncated silently. */
    maxInputTokens: z.number().int().min(1_000).max(2_000_000).default(100_000),
  })
  .strict()
  .superRefine((cfg, ctx) => {
    const add = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
    const byId = new Map<string, z.infer<typeof ProviderSchema>>();
    cfg.providers.forEach((p, i) => {
      if (byId.has(p.id)) add(['providers', i, 'id'], 'duplicate provider id');
      byId.set(p.id, p);
      // Plain http is only for a customer-controlled, in-network endpoint (self-hosted).
      if (p.kind !== 'self_hosted' && !p.baseUrl.startsWith('https://')) add(['providers', i, 'baseUrl'], 'must be https');
      if (p.kind === 'self_hosted' && (!p.allowedOrgIds || p.allowedOrgIds.length === 0)) {
        add(['providers', i, 'allowedOrgIds'], 'self_hosted providers need allowedOrgIds');
      }
      if (p.kind !== 'self_hosted' && p.allowedOrgIds !== undefined) add(['providers', i, 'allowedOrgIds'], 'only for self_hosted');
      if (p.kind !== 'self_hosted' && !p.byok && !p.apiKeyEnv) add(['providers', i, 'apiKeyEnv'], 'required unless byok-only');
      if (p.byok && p.zdrEligible) add(['providers', i, 'zdrEligible'], 'a byok provider cannot claim our ZDR agreement');
    });
    for (const purpose of LLM_PURPOSES) {
      const list = cfg.routing[purpose];
      if (!list) {
        add(['routing', purpose], 'every purpose needs at least one candidate');
        continue;
      }
      list.forEach((r, i) => {
        const p = byId.get(r.provider);
        if (!p) add(['routing', purpose, i, 'provider'], 'unknown provider');
        else if (!p.models.some((m) => m.name === r.model)) add(['routing', purpose, i, 'model'], 'model not listed on provider');
      });
    }
    if (cfg.allowedTiers.includes('byok') && !cfg.providers.some((p) => p.byok)) {
      add(['allowedTiers'], 'byok allowed but no provider has byok: true');
    }
    if (cfg.allowedTiers.includes('self_hosted') && !cfg.providers.some((p) => p.kind === 'self_hosted')) {
      add(['allowedTiers'], 'self_hosted allowed but no self_hosted provider configured');
    }
  });

export type LlmConfig = z.infer<typeof LlmConfigSchema>;
export type LlmProviderConfig = LlmConfig['providers'][number];
export type LlmModelConfig = LlmProviderConfig['models'][number];

export const LLM_CONFIG = Symbol('LLM_CONFIG');

/**
 * Parses LLM_CONFIG_JSON. Errors name zod paths only (never the submitted JSON), and throw at boot when the feature is on
 * so a bad config fails fast instead of at the first audit. When the feature is off the config is not parsed at all.
 */
export function loadLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig | null {
  if (!isAiEnabled(env)) return null;
  const raw = env.LLM_CONFIG_JSON;
  if (!raw || raw.trim() === '') throw new Error('FEATURE_AI_ENABLED is true but LLM_CONFIG_JSON is not set');
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error('LLM_CONFIG_JSON is not valid JSON');
  }
  const parsed = LlmConfigSchema.safeParse(json);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'config'}: ${i.message}`).join('; ');
    throw new Error(`LLM_CONFIG_JSON invalid: ${details}`);
  }
  return parsed.data;
}

/** Estimated tokens for a string. Deliberately pessimistic (3 chars per token) so budgets stop early, not late. */
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / 3);
}

/** cost = tokens * price-per-million / 1e6, rounded UP so metering never under-counts. */
export function costMicros(tokens: number, pricePerMTokMicros: number): number {
  return Math.ceil((tokens * pricePerMTokMicros) / 1_000_000);
}
