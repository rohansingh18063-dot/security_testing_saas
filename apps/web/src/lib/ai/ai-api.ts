"use client";

// React Query hooks for the AI endpoints:
//   GET/PUT /v1/org/ai-settings, GET /v1/org/ai-usage,
//   GET /v1/findings/:id/ai, POST /v1/findings/:id/ai/explain,
//   GET /v1/audits/:id/ai/narrative.
// While FEATURE_AI_ENABLED is off the API answers 503 ai_disabled; callers show AiDisabledNotice.
// AI output never feeds back into finding or check state: nothing here invalidates ["findings"].

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { ensureCsrf } from "@/lib/auth-api";
import { assertAiEnabled } from "./gate";
import { isNotFoundError, shouldRetry } from "./errors";
import type { AiAnnotation, AiNarrative, AiSettingsDto, AiSettingsUpdate, AiUsageDto, FeedbackValue } from "./types";

export const AI_QUERY_KEY = ["ai"] as const;
export const aiSettingsKey = ["ai", "settings"] as const;
export const aiUsageKey = ["ai", "usage"] as const;
export const findingAiKey = (id: string) => ["ai", "finding", id] as const;
export const auditNarrativeKey = (id: string) => ["ai", "narrative", id] as const;

const KINDS = new Set(["triage", "explanation", "correlation", "narrative"]);

/** Keeps only well-formed annotations; anything else is dropped rather than half-rendered. */
export function normaliseAnnotations(raw: unknown): AiAnnotation[] {
  const list = Array.isArray(raw) ? raw : Array.isArray((raw as { annotations?: unknown })?.annotations) ? (raw as { annotations: unknown[] }).annotations : [];
  const out: AiAnnotation[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const a = item as Partial<AiAnnotation>;
    if (typeof a.id !== "string" || typeof a.summary !== "string" || typeof a.kind !== "string" || !KINDS.has(a.kind)) continue;
    out.push({ ...(a as AiAnnotation), evidence: Array.isArray(a.evidence) ? a.evidence : [] });
  }
  return out;
}

// ---- Adapters (reviewer fix) -------------------------------------------------------------------------------------
// The API (3a, packages/shared/src/llm.ts) returns AiSettingsDto/AiUsageDto with different field names than the page was
// written against, and its PUT body is strict (unknown keys are rejected). These pure functions translate both ways so the
// page and components keep their simpler view types. Only cost budgets (micro-dollars) are edited on this page; token
// budgets stay as configured on the server.
interface ApiSettings {
  featureEnabled: boolean;
  aiEnabled: boolean;
  policyTier: AiSettingsDto["policyTier"];
  availableTiers: NonNullable<AiSettingsDto["availableTiers"]>;
  standardAcceptance: { acceptedAt: string; termsVersion: string; current: boolean } | null;
  budgets: { perAuditCostMicros: number; monthlyCostMicros: number };
  subProcessors: unknown[];
}
interface ApiUsage {
  month: string;
  totals: { calls: number; cachedCalls: number; blockedCalls: number; inputTokens: number; outputTokens: number; costMicros: number };
  breakdown: { purpose: AiUsageDto["byPurpose"][number]["purpose"]; calls: number; costMicros: number }[];
  budget: { monthlyCostMicrosRemaining: number };
}

export function adaptSettings(r: ApiSettings): AiSettingsDto {
  return {
    featureEnabled: r.featureEnabled,
    aiEnabled: r.aiEnabled === true,
    policyTier: r.policyTier,
    // Only a CURRENT acceptance counts; an old-version record is shown with its own version so the page says "accept again".
    standardTermsAcceptedAt: r.standardAcceptance?.acceptedAt ?? null,
    standardTermsVersion: r.standardAcceptance?.termsVersion ?? null,
    availableTiers: r.availableTiers,
    providerConfigured: r.subProcessors.length > 0,
    perAuditBudgetMicros: r.budgets.perAuditCostMicros,
    perOrgMonthlyBudgetMicros: r.budgets.monthlyCostMicros,
  };
}

export function toApiUpdate(b: AiSettingsUpdate) {
  return {
    ...(b.aiEnabled !== undefined ? { aiEnabled: b.aiEnabled } : {}),
    policyTier: b.policyTier,
    ...(b.acceptStandardTerms ? { acceptStandardTerms: { termsVersion: b.acceptStandardTerms.version, confirm: true as const } } : {}),
    budgets: { perAuditCostMicros: b.perAuditBudgetMicros, monthlyCostMicros: b.perOrgMonthlyBudgetMicros },
  };
}

export function adaptUsage(r: ApiUsage): AiUsageDto {
  const [y, m] = r.month.split("-").map(Number);
  const start = new Date(Date.UTC(y!, (m ?? 1) - 1, 1));
  const end = new Date(Date.UTC(y!, m ?? 1, 1));
  return {
    periodStart: start.toISOString(),
    periodEnd: end.toISOString(),
    callCount: r.totals.calls,
    cachedCount: r.totals.cachedCalls,
    blockedCount: r.totals.blockedCalls,
    inputTokens: r.totals.inputTokens,
    outputTokens: r.totals.outputTokens,
    costMicros: r.totals.costMicros,
    // The API reports what is left; month spend + remaining is the monthly cost limit.
    budgetMicros: r.totals.costMicros + r.budget.monthlyCostMicrosRemaining,
    byPurpose: r.breakdown.map((b) => ({ purpose: b.purpose, calls: b.calls, costMicros: b.costMicros })),
  };
}

export function useAiSettings(): UseQueryResult<AiSettingsDto> {
  const qc = useQueryClient();
  return useQuery<AiSettingsDto, Error>({
    queryKey: aiSettingsKey,
    queryFn: async ({ signal }) => {
      await assertAiEnabled(qc, signal);
      return adaptSettings(await apiFetch<ApiSettings>("/org/ai-settings", { signal }));
    },
    retry: shouldRetry,
    retryOnMount: false,
  });
}

export function useUpdateAiSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: AiSettingsUpdate) => {
      await ensureCsrf();
      return adaptSettings(await apiFetch<ApiSettings>("/org/ai-settings", { method: "PUT", body: toApiUpdate(body) }));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: AI_QUERY_KEY }),
  });
}

export function useAiUsage(): UseQueryResult<AiUsageDto> {
  const qc = useQueryClient();
  return useQuery<AiUsageDto, Error>({
    queryKey: aiUsageKey,
    queryFn: async ({ signal }) => {
      await assertAiEnabled(qc, signal);
      return adaptUsage(await apiFetch<ApiUsage>("/org/ai-usage", { signal }));
    },
    retry: shouldRetry,
    retryOnMount: false,
  });
}

export function useFindingAi(findingId: string): UseQueryResult<AiAnnotation[]> {
  const qc = useQueryClient();
  return useQuery<AiAnnotation[], Error>({
    queryKey: findingAiKey(findingId),
    queryFn: async ({ signal }) => {
      await assertAiEnabled(qc, signal);
      return normaliseAnnotations(await apiFetch<unknown>(`/findings/${encodeURIComponent(findingId)}/ai`, { signal }));
    },
    enabled: findingId.length > 0,
    retry: shouldRetry,
    retryOnMount: false,
  });
}

/** Asks for an explanation. The result is an annotation only; the finding is untouched. */
export function useExplainFinding(findingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await assertAiEnabled(qc);
      await ensureCsrf();
      return apiFetch<unknown>(`/findings/${encodeURIComponent(findingId)}/ai/explain`, { method: "POST", body: {} });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: findingAiKey(findingId) }),
  });
}

/** null = no narrative exists yet (404). 503 ai_disabled is left to throw. */
export function useAuditNarrative(auditId: string): UseQueryResult<AiNarrative | null> {
  const qc = useQueryClient();
  return useQuery<AiNarrative | null, Error>({
    queryKey: auditNarrativeKey(auditId),
    queryFn: async ({ signal }) => {
      await assertAiEnabled(qc, signal);
      try {
        const raw = await apiFetch<unknown>(`/audits/${encodeURIComponent(auditId)}/ai/narrative`, { signal });
        const first = normaliseAnnotations(Array.isArray(raw) ? raw : [(raw as { narrative?: unknown })?.narrative ?? raw])[0];
        return first ? ({ ...first, auditId } as AiNarrative) : null;
      } catch (e) {
        if (isNotFoundError(e)) return null;
        throw e;
      }
    },
    enabled: auditId.length > 0,
    retry: shouldRetry,
    retryOnMount: false,
  });
}

/**
 * Thumbs feedback on one annotation. Feedback only tunes future prompts; it never changes a finding.
 * TODO(confirm with 3c): this endpoint is not in the brief. Until it exists the call fails and the UI says so.
 */
export function useAiFeedback(findingId: string) {
  return useMutation({
    mutationFn: async (v: { annotationId: string; value: FeedbackValue }) => {
      await ensureCsrf();
      await apiFetch<unknown>(
        `/findings/${encodeURIComponent(findingId)}/ai/${encodeURIComponent(v.annotationId)}/feedback`,
        { method: "POST", body: { value: v.value } },
      );
    },
  });
}
