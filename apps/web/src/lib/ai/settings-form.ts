// Pure form logic for the AI settings page (tested without a DOM).

import { MAX_BUDGET_MICROS, parseDollarsToMicros } from "./money";
import { STANDARD_TERMS_VERSION } from "./tiers";
import type { AiSettingsDto, AiSettingsUpdate, LlmPolicyTier } from "./types";

export interface BudgetInput {
  perAudit: string;
  perOrgMonthly: string;
}

export type BudgetResult =
  | { ok: true; perAuditBudgetMicros: number; perOrgMonthlyBudgetMicros: number }
  | { ok: false; errors: { perAudit?: string; perOrgMonthly?: string } };

export function validateBudgets(input: BudgetInput): BudgetResult {
  const errors: { perAudit?: string; perOrgMonthly?: string } = {};
  const perAudit = parseDollarsToMicros(input.perAudit);
  const perOrg = parseDollarsToMicros(input.perOrgMonthly);
  if (perAudit === null || perAudit <= 0) errors.perAudit = "Enter an amount in dollars above 0, with at most 2 decimals.";
  if (perOrg === null || perOrg <= 0) errors.perOrgMonthly = "Enter an amount in dollars above 0, with at most 2 decimals.";
  if (perAudit !== null && perOrg !== null && perAudit > perOrg && !errors.perAudit) {
    errors.perAudit = "The per-audit limit cannot be higher than the monthly limit.";
  }
  if (errors.perAudit || errors.perOrgMonthly) return { ok: false, errors };
  return { ok: true, perAuditBudgetMicros: perAudit!, perOrgMonthlyBudgetMicros: Math.min(perOrg!, MAX_BUDGET_MICROS) };
}

/** True when the saved acceptance covers the CURRENT wording version. */
export function hasCurrentStandardAcceptance(s: AiSettingsDto): boolean {
  return s.standardTermsAcceptedAt !== null && s.standardTermsVersion === STANDARD_TERMS_VERSION;
}

/** Standard tier needs an explicit, current acceptance before it can be saved. */
export function needsStandardAcceptance(s: AiSettingsDto, chosen: LlmPolicyTier): boolean {
  return chosen === "standard" && !hasCurrentStandardAcceptance(s);
}

export type BuildResult = { ok: true; body: AiSettingsUpdate } | { ok: false; error: string };

export function buildUpdate(args: {
  current: AiSettingsDto;
  tier: LlmPolicyTier | null;
  accepted: boolean;
  /** Org opt-in switch; pass the form value. Omit to leave unchanged. */
  aiEnabled?: boolean;
  budgets: BudgetInput;
}): BuildResult {
  if (!args.tier) return { ok: false, error: "Choose how your data may be handled before saving." };
  const b = validateBudgets(args.budgets);
  if (!b.ok) return { ok: false, error: "Fix the budget amounts shown below." };
  const needs = needsStandardAcceptance(args.current, args.tier);
  if (needs && !args.accepted) return { ok: false, error: "Tick the acceptance box to use the Standard tier." };
  return {
    ok: true,
    body: {
      ...(args.aiEnabled !== undefined ? { aiEnabled: args.aiEnabled } : {}),
      policyTier: args.tier,
      ...(needs ? { acceptStandardTerms: { version: STANDARD_TERMS_VERSION } } : {}),
      perAuditBudgetMicros: b.perAuditBudgetMicros,
      perOrgMonthlyBudgetMicros: b.perOrgMonthlyBudgetMicros,
    },
  };
}
