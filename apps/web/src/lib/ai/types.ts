// Wire types for the AI endpoints (briefs 3a settings/usage, 3c annotations).
// AiAnnotationDto and LlmPolicyTier come from @audit/shared (staged in
// phase37/packages/shared/src/ai-annotation.ts and llm.ts; the integrator adds
// them to the barrel). Settings/usage DTOs are not in the fixed contracts, so
// they are defined here from the brief: TODO(confirm against 3a controller).

import type { AiAnnotationDto, LlmPolicyTier, LlmPurpose } from "@audit/shared";

export type { AiAnnotationDto, LlmPolicyTier, LlmPurpose };

/** Triage output is a SUGGESTION only (contract 3). Never applied to the finding. */
export type TriageSuggestion = "likely_false_positive" | "likely_real" | "needs_review";

/**
 * AiAnnotationDto plus the optional triage suggestion value. The fixed contract
 * has no dedicated field, so the UI reads `triageSuggestion` when 3c sends it.
 * TODO(confirm with 3c): field name.
 */
export type AiAnnotation = AiAnnotationDto & { triageSuggestion?: TriageSuggestion | null };

/** Narrative annotation: belongs to an audit, so there may be no finding id. */
export type AiNarrative = Omit<AiAnnotation, "findingId"> & { auditId: string; findingId?: string | null };

export interface AiSettingsDto {
  /** Platform-wide FEATURE_AI_ENABLED state as the API reports it. */
  featureEnabled: boolean;
  /** Organisation opt-in (org_ai_settings.ai_enabled). Default false: nothing is sent to any model until an owner turns it on. */
  aiEnabled: boolean;
  /** null = the organisation has not chosen yet; AI stays unusable until it does. */
  policyTier: LlmPolicyTier | null;
  /** Set only when an admin accepted the standard-tier wording. */
  standardTermsAcceptedAt: string | null;
  standardTermsVersion: string | null;
  /** Tiers this platform deployment offers; absent = all four. */
  availableTiers?: LlmPolicyTier[];
  /** Whether the BYOK key / self-hosted endpoint is configured (never the value itself). */
  providerConfigured?: boolean;
  perAuditBudgetMicros: number;
  perOrgMonthlyBudgetMicros: number;
}

export interface AiSettingsUpdate {
  /** Organisation opt-in; omitted when unchanged. */
  aiEnabled?: boolean;
  policyTier: LlmPolicyTier;
  /** Required when choosing the standard tier without a current acceptance. */
  acceptStandardTerms?: { version: string };
  perAuditBudgetMicros: number;
  perOrgMonthlyBudgetMicros: number;
}

export interface AiUsageDto {
  periodStart: string;
  periodEnd: string;
  callCount: number;
  cachedCount: number;
  /** Calls refused by the gateway (tier gate, budget or redaction block). */
  blockedCount: number;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
  budgetMicros: number;
  byPurpose: { purpose: LlmPurpose; calls: number; costMicros: number }[];
}

export type FeedbackValue = "helpful" | "not_helpful";
