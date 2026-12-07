// Phase 3 (3c-ai-triage): the AI annotation contract shared by the API, the worker and the web app.
//
// RULES THAT SHAPE THESE TYPES (docs/08 sections 3 and 7, docs/05 T07):
//  - An annotation is advice. It has no field that can carry a severity, a status or a check outcome, so no
//    consumer can apply one by accident. The deterministic engine owns those.
//  - `label` is the literal 'AI-generated' on every annotation. The database also enforces it (migration 0022).
//  - Every annotation is evidence-linked: file/line ranges plus a hash of the exact text the model was shown.
//    Evidence never carries the snippet itself, so a secret cannot ride along in this DTO.
//  - The model never sees UUIDs. It sees aliases (E1, F1) which the API maps back; unknown aliases are rejected.
import { z } from 'zod';

export const AI_LABEL = 'AI-generated' as const;

export type AiAnnotationKind = 'triage' | 'explanation' | 'correlation' | 'narrative';

// Reviewer fix: AiConfidence and AiTriageSuggestion were declared here AND in 3b's ai-context.ts. Two `export *` of the
// same name from the shared barrel is a TS2308 error. Declared once in ai-context.ts; re-exported here (same binding, so
// the barrel is not ambiguous). Triage output is a SUGGESTION shown beside the deterministic status, never applied.
import type { AiConfidence, AiTriageSuggestion } from './ai-context.js';
export type { AiConfidence, AiTriageSuggestion };

/** Named AiEvidenceRef (the fixed contract calls it EvidenceRef) to avoid a barrel-export name clash. */
export interface AiEvidenceRef {
  file: string;
  startLine: number;
  endLine: number;
  /** sha256 hex of the exact context text shown to the model for this reference. */
  snippetHash: string;
}

/** A labelled block of plain text (rendered as text only, never as HTML or markdown). */
export interface AiAnnotationSection {
  heading: string;
  text: string;
  /** Narrative paragraphs: the findings this paragraph cites (the UI links them). */
  findingIds?: string[];
}

export interface AiAnnotationDto {
  id: string;
  /** null only for kind 'narrative' (audit level). */
  findingId: string | null;
  auditId: string;
  kind: AiAnnotationKind;
  label: typeof AI_LABEL;
  summary: string;
  sections: AiAnnotationSection[];
  evidence: AiEvidenceRef[];
  confidence: AiConfidence;
  /** Only for kind 'triage'. */
  suggestion: AiTriageSuggestion | null;
  /** Same value as `suggestion`: the name the web app (3e) reads. Kept so neither side has to change. */
  triageSuggestion: AiTriageSuggestion | null;
  /** Correlation: the other findings in the same suspected root cause. Narrative: the findings it cites. */
  relatedFindingIds: string[];
  /** Correlation only: groups members of one suspected root cause. */
  groupKey: string | null;
  model: string;
  promptVersion: string;
  createdAt: string;
  /** The calling user's latest thumbs on this annotation, if any. */
  myFeedback: 'up' | 'down' | null;
}

/** Why a finding or audit shows no AI content. Messages are produced server-side in plain language. */
export type AiAvailabilityCode =
  | 'ok'
  | 'feature_disabled'
  | 'not_run_yet'
  | 'policy_blocked'
  | 'budget_exhausted'
  | 'excluded_module'
  | 'not_assessed'
  | 'run_failed';

export interface AiAvailability {
  code: AiAvailabilityCode;
  message: string;
}

export interface FindingAiResponse {
  /** Always 'AI-generated': a reminder for clients that this block is advice, not a verdict. */
  label: typeof AI_LABEL;
  availability: AiAvailability;
  annotations: AiAnnotationDto[];
  /** True when the caller may ask for an on-demand explanation (flag on, none stored yet, module allowed). */
  canRequestExplanation: boolean;
}

/** Facts come from the deterministic engine, never from the model. Shown next to the narrative. */
export interface AuditNarrativeFacts {
  auditStatus: string;
  openFindingsBySeverity: Record<'critical' | 'high' | 'medium' | 'low' | 'info', number>;
  totalOpenFindings: number;
}

export interface AuditNarrativeResponse {
  label: typeof AI_LABEL;
  availability: AiAvailability;
  facts: AuditNarrativeFacts | null;
  narrative: AiAnnotationDto | null;
}

export type AiRunState = 'queued' | 'running' | 'completed' | 'skipped' | 'failed';

export interface AuditAiStatusResponse {
  label: typeof AI_LABEL;
  availability: AiAvailability;
  state: AiRunState | null;
  counts: { triaged: number; explained: number; correlated: number; skippedBudget: number; invalidOutput: number; redactionBlocked: number };
}

// ------------------------------------------------------------------ requests
export const AI_FEEDBACK_REASONS = [
  'wrong_verdict',
  'inaccurate_evidence',
  'not_helpful',
  'unclear',
  'other',
] as const;
export type AiFeedbackReason = (typeof AI_FEEDBACK_REASONS)[number];

export const AiFeedbackRequestSchema = z
  .object({
    rating: z.enum(['up', 'down']),
    reason: z.enum(AI_FEEDBACK_REASONS).optional(),
    // Free text is stored and shown to staff. It is screened for credentials by the API before it is saved.
    comment: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((v) => v.rating === 'up' || v.reason !== undefined, {
    message: 'reason is required for a thumbs-down',
    path: ['reason'],
  });
export type AiFeedbackRequest = z.infer<typeof AiFeedbackRequestSchema>;

/**
 * Alias body used by the web app (3e): POST /findings/:id/ai/:annotationId/feedback { value }.
 * helpful maps to rating 'up'; not_helpful maps to rating 'down' with reason 'not_helpful'. No free text.
 */
export const AiFeedbackValueRequestSchema = z.object({ value: z.enum(['helpful', 'not_helpful']) }).strict();
export type AiFeedbackValueRequest = z.infer<typeof AiFeedbackValueRequestSchema>;

/**
 * On-demand explanation takes NO user text on purpose: the prompt is built only from stored data, so the caller
 * cannot steer the model.
 */
export const AiExplainRequestSchema = z.object({}).strict();
export type AiExplainRequest = z.infer<typeof AiExplainRequestSchema>;

// ------------------------------------------------------------ internal (worker)
export const AI_TRIAGE_QUEUE = 'ai-triage' as const;

export interface AiTriageJobData {
  orgId: string;
  auditId: string;
  /** Worker token, scope 'ai', bound to this audit. Never logged. */
  workerToken: string;
}

export const AiTriageBatchRequestSchema = z
  .object({ findingIds: z.array(z.string().uuid()).min(1).max(10) })
  .strict();
export type AiTriageBatchRequest = z.infer<typeof AiTriageBatchRequestSchema>;

/** The worker reports its own progress. 'queued' and 'skipped' are written by the finish hook, not accepted here. */
export const AiRunStateRequestSchema = z
  .object({
    state: z.enum(['running', 'completed', 'failed']),
    reasonCode: z.enum(['budget_exhausted', 'policy_blocked', 'worker_error']).optional(),
    counts: z
      .object({
        triaged: z.number().int().min(0).max(100000).optional(),
        explained: z.number().int().min(0).max(100000).optional(),
        correlated: z.number().int().min(0).max(100000).optional(),
        skippedBudget: z.number().int().min(0).max(100000).optional(),
        invalidOutput: z.number().int().min(0).max(100000).optional(),
        redactionBlocked: z.number().int().min(0).max(100000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type AiRunStateRequest = z.infer<typeof AiRunStateRequestSchema>;

export interface AiTriagePlanResponse {
  /** Findings worth a triage call, most severe first, already filtered (excluded modules, already annotated). */
  findingIds: string[];
  totalOpen: number;
  excludedModule06: number;
  alreadyAnnotated: number;
  cappedAt: number | null;
}

export type AiStopReason = 'feature_disabled' | 'policy_blocked' | 'budget_exhausted';

export interface AiBatchResultResponse {
  created: number;
  invalidOutput: number;
  /** Set when the worker must stop the whole job (nothing further will succeed). */
  stop: AiStopReason | null;
}
