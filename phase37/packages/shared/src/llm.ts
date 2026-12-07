// LLM gateway contract (Phase 3a). Shared by the API gateway, the audit-worker AI clients and the web settings page.
// Rules that hold for every type here:
//  - No request/response type carries a secret value, an API key or a stored prompt.
//  - AI output never decides severity, status or a check outcome; this contract has no field that could.
// Error messages produced by the schemas never echo submitted values.

import { z } from 'zod';

// ---------------------------------------------------------------------------------------------- core contract

export const LLM_POLICY_TIERS = ['zdr_only', 'standard', 'byok', 'self_hosted'] as const;
export type LlmPolicyTier = (typeof LLM_POLICY_TIERS)[number];
export const LlmPolicyTierSchema = z.enum(LLM_POLICY_TIERS);

export const LLM_PURPOSES = ['triage', 'explain', 'correlate', 'narrative', 'module_assist', 'patch'] as const;
export type LlmPurpose = (typeof LLM_PURPOSES)[number];
export const LlmPurposeSchema = z.enum(LLM_PURPOSES);

/** Default tier for every org. The most restrictive one. */
export const DEFAULT_LLM_POLICY_TIER: LlmPolicyTier = 'zdr_only';

/**
 * A pointer to the evidence a prompt was built from. A reference never contains content, so it can be stored and
 * logged. The content itself is fetched by the caller, redacted by the gateway, then sent.
 */
export const ContextRefSchema = z
  .object({
    kind: z.enum(['finding', 'file_range', 'rule', 'dependency', 'check_result']),
    /** finding id, 'path:startLine-endLine', rule id, 'name@version' or check id. Opaque to the gateway. */
    id: z.string().min(1).max(500),
    /** Optional sha256 hex of the referenced content (lets a reviewer confirm what was sent). */
    sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  })
  .strict();
export type ContextRef = z.infer<typeof ContextRefSchema>;

export const LLM_LIMITS = {
  maxMessages: 20,
  maxMessageChars: 120_000,
  maxSystemChars: 20_000,
  maxOutputTokensCeiling: 8_192,
  maxContextRefs: 100,
} as const;

export const LlmMessageSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    content: z.string().max(LLM_LIMITS.maxMessageChars),
  })
  .strict();

/** Shape the in-process gateway takes. orgId is trusted here (the caller got it from a session or a worker token). */
export const LlmRequestSchema = z
  .object({
    orgId: z.string().uuid(),
    auditId: z.string().uuid().optional(),
    findingId: z.string().uuid().optional(),
    purpose: LlmPurposeSchema,
    system: z.string().min(1).max(LLM_LIMITS.maxSystemChars),
    messages: z.array(LlmMessageSchema).min(1).max(LLM_LIMITS.maxMessages),
    maxOutputTokens: z.number().int().min(16).max(LLM_LIMITS.maxOutputTokensCeiling),
    contextRefs: z.array(ContextRefSchema).max(LLM_LIMITS.maxContextRefs),
  })
  .strict();
export type LlmRequest = z.infer<typeof LlmRequestSchema>;

export interface LlmResult {
  text: string;
  model: string;
  usage: { inputTokens: number; outputTokens: number; costMicros: number };
  cached: boolean;
  /**
   * redactedCount: how many spans were replaced before sending (and in the reply).
   * blocked: a request the redactor could not make safe is never sent; the gateway then THROWS
   * (code 'redaction_blocked'), so a returned result always has blocked === false.
   */
  redaction: { redactedCount: number; blocked: boolean };
  policyTier: LlmPolicyTier;
}

/** Worker -> API body for POST /v1/internal/ai/complete. orgId comes from the worker token, never from the body. */
export const InternalAiCompleteRequestSchema = LlmRequestSchema.omit({ orgId: true }).strict();
export type InternalAiCompleteRequest = z.infer<typeof InternalAiCompleteRequestSchema>;

/** Worker -> API body for POST /v1/internal/ai/budget (lets a worker skip enrichment before building prompts). */
export const InternalAiBudgetRequestSchema = z.object({ auditId: z.string().uuid().optional() }).strict();
export type InternalAiBudgetRequest = z.infer<typeof InternalAiBudgetRequestSchema>;

// ---------------------------------------------------------------------------------------------- stable error codes

export const LLM_ERROR_CODES = [
  'ai_disabled', // FEATURE_AI_ENABLED is not 'true' (503)
  'ai_not_enabled_for_org', // the org has not opted in (403)
  'policy_blocked', // no provider/model satisfies the org tier (403)
  'standard_not_accepted', // tier 'standard' without a current acceptance record (403)
  'redaction_blocked', // redaction cannot guarantee safety (422)
  'budget_exceeded', // per-audit or per-org hard stop (429)
  'invalid_request', // (400)
  'ai_provider_unavailable', // every allowed provider failed (503)
  'output_rejected', // reply failed the output screen (422)
] as const;
export type LlmErrorCode = (typeof LLM_ERROR_CODES)[number];

// ---------------------------------------------------------------------------------------------- org AI settings

/** Version of the text the owner accepts for the 'standard' tier. Bump it to force re-acceptance. */
export const STANDARD_TERMS_VERSION = '2026-12-v1';

/** Opaque reference to a customer-held provider key in the secret manager. The key itself is never accepted. */
export const BYOK_REF_RE = /^ref:[a-z0-9][a-z0-9._/-]{2,100}$/;

export const AiBudgetSettingsSchema = z
  .object({
    perAuditTokens: z.number().int().min(1_000).max(50_000_000),
    monthlyTokens: z.number().int().min(1_000).max(5_000_000_000),
    /** 1_000_000 micros = 1 currency unit (USD by operator config). */
    perAuditCostMicros: z.number().int().min(0).max(1_000_000_000_000),
    monthlyCostMicros: z.number().int().min(0).max(100_000_000_000_000),
  })
  .strict();
export type AiBudgetSettings = z.infer<typeof AiBudgetSettingsSchema>;

export const AiSettingsUpdateRequestSchema = z
  .object({
    /** Org-level opt-in. Off by default; nothing is sent to any model while it is off. */
    aiEnabled: z.boolean().optional(),
    policyTier: LlmPolicyTierSchema.optional(),
    /** Required (and only meaningful) when moving to 'standard' without a current acceptance on record. */
    acceptStandardTerms: z
      .object({ termsVersion: z.string().min(1).max(40), confirm: z.literal(true) })
      .strict()
      .optional(),
    budgets: AiBudgetSettingsSchema.partial().strict().optional(),
    debugRetention: z
      .object({
        enabled: z.boolean(),
        /** Mandatory expiry: 1 hour to 7 days. Debug retention can never be open-ended. */
        hours: z.number().int().min(1).max(168).optional(),
      })
      .strict()
      .superRefine((v, ctx) => {
        if (v.enabled && v.hours === undefined) {
          ctx.addIssue({ code: 'custom', path: ['hours'], message: 'hours is required when debug retention is on' });
        }
      })
      .optional(),
    /** Reference only, e.g. 'ref:acme/anthropic-key'. A raw key fails this pattern and is rejected unread. */
    byokKeyRef: z.string().regex(BYOK_REF_RE, 'must look like ref:<name>').nullable().optional(),
  })
  .strict();
export type AiSettingsUpdateRequest = z.infer<typeof AiSettingsUpdateRequestSchema>;

export interface AiSubProcessorDto {
  providerId: string;
  kind: 'anthropic' | 'openai_compatible' | 'self_hosted';
  zdrEligible: boolean;
  /** Date the operator last verified the retention terms (ISO date) or null when never verified. */
  termsVerifiedAt: string | null;
}

export interface AiSettingsDto {
  /** Global switch (FEATURE_AI_ENABLED). When false the API answers 503 ai_disabled instead of this DTO. */
  featureEnabled: boolean;
  aiEnabled: boolean;
  policyTier: LlmPolicyTier;
  /** Tiers the operator allows by configuration. byok and self_hosted appear only when configured. */
  availableTiers: LlmPolicyTier[];
  standardTermsVersion: string;
  standardAcceptance: { acceptedAt: string; acceptedByUserId: string; termsVersion: string; current: boolean } | null;
  budgets: AiBudgetSettings;
  debugRetention: { enabled: boolean; expiresAt: string | null };
  byokKeyRef: string | null;
  subProcessors: AiSubProcessorDto[];
}

// ---------------------------------------------------------------------------------------------- usage

export type AiBudgetState = 'ok' | 'warning' | 'exhausted';

export interface AiUsageBreakdownRow {
  purpose: LlmPurpose;
  model: string;
  calls: number;
  cachedCalls: number;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
}

export interface AiUsageDto {
  /** 'YYYY-MM' (UTC) the monthly figures cover. */
  month: string;
  auditId: string | null;
  totals: { calls: number; cachedCalls: number; blockedCalls: number; inputTokens: number; outputTokens: number; costMicros: number };
  breakdown: AiUsageBreakdownRow[];
  budget: {
    state: AiBudgetState;
    monthlyTokensRemaining: number;
    monthlyCostMicrosRemaining: number;
    /** Present only when auditId was requested. */
    auditTokensRemaining: number | null;
    auditCostMicrosRemaining: number | null;
  };
  note: string;
}

export interface AiBudgetStatusDto {
  allowed: boolean;
  state: AiBudgetState;
  tokensRemaining: number;
  costMicrosRemaining: number;
}

/** The exact words every consumer must show next to AI text. Kept here so the label cannot drift. */
export const AI_GENERATED_LABEL = 'AI-generated' as const;
