// Audit plan: "Will run" / "Will NOT run (and why)" (Doc 09 section 4.3, Doc 07 POST /audits/plan).
// Two shapes live here:
//  - the Doc 07 wire types (snake_case, per check) kept for compatibility: AuditRequest, PlannedCheck,
//    SkippedCheck and LegacyAuditPlan (formerly named AuditPlan);
//  - the Sprint 3 per-module plan produced by buildAuditPlan (plan.ts): AuditPlan, camelCase.

import { z } from 'zod';
import type { ReasonCode } from './outcome.js';
import { DetectionResultSchema } from './detection.js';

export type AuditProfile = 'quick' | 'standard' | 'deep' | 'custom';
export type AuditMode = 'A' | 'B' | 'C';

export interface AuditRequest {
  project_version_id: string; // uuid
  profile: AuditProfile;
  modules?: string[];
  modes?: AuditMode[];
  live_target_id?: string; // uuid
}

export interface PlannedCheck {
  module: string;
  check: string;
}

export interface SkippedCheck extends PlannedCheck {
  reason_code: ReasonCode | (string & {});
  /** Optional plain-language explanation for the UI. Additive to Doc 07. */
  reason_text?: string;
}

/** Doc 07 per-check plan shape. Nothing in the codebase produces it yet. */
export interface LegacyAuditPlan {
  will_run: PlannedCheck[];
  will_not_run: SkippedCheck[];
  estimated_cost?: { llm_usd?: number; scan_minutes?: number };
}

// ---------------------------------------------------------------------------
// Sprint 3 per-module plan
// ---------------------------------------------------------------------------

export const AuditProfileSchema = z.enum(['quick', 'standard', 'deep', 'custom']);

export const LlmPolicySchema = z.enum(['disabled', 'zdr_only', 'redacted', 'allow_all']);
export type LlmPolicy = z.infer<typeof LlmPolicySchema>;

export const PlannedModuleSchema = z.object({
  moduleId: z.string(),
  name: z.string(),
  tier: z.enum(['T1', 'T2', 'T3', 'T4', 'T5']),
  mode: z.enum(['A', 'B', 'C']),
  estimatedSeconds: z.number().int().nonnegative(),
});
export type PlannedModule = z.infer<typeof PlannedModuleSchema>;

export const SkippedModuleSchema = z.object({
  moduleId: z.string(),
  name: z.string(),
  /** A ReasonCode value; kept a string so a newer API never breaks an older client. */
  reasonCode: z.string(),
  reason: z.string(),
  howToEnable: z.string().optional(),
  plannedPhase: z.number().int().positive().optional(),
});
export type SkippedModule = z.infer<typeof SkippedModuleSchema>;

export const AuditPlanSchema = z.object({
  profile: AuditProfileSchema,
  willRun: z.array(PlannedModuleSchema),
  willNotRun: z.array(SkippedModuleSchema),
  estimate: z.object({
    seconds: z.number().int().nonnegative(),
    /** No AI cost is computed in Sprint 3; null means "not estimated", never zero. */
    aiCost: z.null(),
    note: z.string(),
  }),
  dataPolicy: z.object({ llm: LlmPolicySchema, description: z.string() }),
  stack: DetectionResultSchema.nullable(),
  warnings: z.array(z.string()),
});
export type AuditPlan = z.infer<typeof AuditPlanSchema>;
