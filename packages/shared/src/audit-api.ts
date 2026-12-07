// Audit API wire types (Doc 07) and internal worker payloads. Zod schemas with inferred types.

import { z } from 'zod';
import { AuditPlanSchema, AuditProfileSchema } from './audit-plan.js';
import { AUDIT_MODULE_STATUSES, AUDIT_STATUSES, ERROR_KINDS } from './audit-state.js';
import { DetectionResultSchema } from './detection.js';

export const AuditStatusSchema = z.enum(AUDIT_STATUSES);
export const AuditModuleStatusSchema = z.enum(AUDIT_MODULE_STATUSES);
export const ErrorKindSchema = z.enum(ERROR_KINDS);

// AuditProfileSchema and AuditPlanSchema live in audit-plan.ts (single export, re-exported by index.ts).

// ---- Requests ----

export const AuditPlanRequestSchema = z.object({
  projectId: z.string().uuid(),
  snapshotId: z.string().uuid().optional(),
  profile: AuditProfileSchema,
  modules: z.array(z.string()).optional(),
});
export type AuditPlanRequest = z.infer<typeof AuditPlanRequestSchema>;

/** Same shape as the plan request; the server recomputes the plan and never trusts a client plan. */
export const AuditCreateRequestSchema = AuditPlanRequestSchema;
export type AuditCreateRequest = z.infer<typeof AuditCreateRequestSchema>;

// ---- Responses ----

export const AuditModuleDtoSchema = z.object({
  moduleId: z.string(),
  name: z.string(),
  status: AuditModuleStatusSchema,
  reasonCode: z.string().nullable(),
  reason: z.string().nullable(),
  attempts: z.number().int().nonnegative(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type AuditModuleDto = z.infer<typeof AuditModuleDtoSchema>;

export const AuditDtoSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  snapshotId: z.string().uuid(),
  profile: AuditProfileSchema,
  status: AuditStatusSchema,
  cancelRequested: z.boolean(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  modules: z.array(AuditModuleDtoSchema),
  plan: AuditPlanSchema,
  progress: z.object({ total: z.number().int().nonnegative(), done: z.number().int().nonnegative() }),
});
export type AuditDto = z.infer<typeof AuditDtoSchema>;

export const AuditSummaryDtoSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  projectName: z.string(),
  profile: AuditProfileSchema,
  status: AuditStatusSchema,
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  // One required counter per status (z.record with an enum key infers a Partial and a cast broke declaration emit).
  moduleCounts: z.object({
    pending: z.number().int().nonnegative(),
    running: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    not_assessed: z.number().int().nonnegative(),
    not_applicable: z.number().int().nonnegative(),
    error: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
  }),
});
export type AuditSummaryDto = z.infer<typeof AuditSummaryDtoSchema>;

export const AuditListResponseSchema = z.object({ audits: z.array(AuditSummaryDtoSchema) });
export type AuditListResponse = z.infer<typeof AuditListResponseSchema>;

// ---- Events (SSE) ----

export const AUDIT_EVENT_TYPES = [
  'audit.queued',
  'audit.started',
  'detect.completed',
  'module.started',
  'module.completed',
  'module.not_assessed',
  'module.error',
  'module.retrying',
  'audit.cancel_requested',
  'audit.cancelled',
  'audit.completed',
  'audit.failed',
] as const;
export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];

export const AuditEventSchema = z.object({
  seq: z.number().int().nonnegative(),
  type: z.enum(AUDIT_EVENT_TYPES),
  at: z.string(),
  payload: z.record(z.unknown()),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

/** Events after which the SSE stream closes. */
export const TERMINAL_AUDIT_EVENT_TYPES: readonly AuditEventType[] = [
  'audit.completed',
  'audit.failed',
  'audit.cancelled',
];

export const DetectionResponseSchema = z.object({
  detection: DetectionResultSchema.nullable(),
  snapshotId: z.string().uuid().nullable(),
});
export type DetectionResponse = z.infer<typeof DetectionResponseSchema>;

// ---- Internal worker payloads ----

export const RunSpecSchema = z.object({
  orgId: z.string().uuid(),
  auditId: z.string().uuid(),
  snapshotObjectKey: z.string(),
  modules: z.array(z.object({ moduleId: z.string() })),
  limits: z.object({
    moduleTimeoutSeconds: z.number().int().positive(),
    auditTimeoutSeconds: z.number().int().positive(),
  }),
  /** Phase 2 (GitHub ingest): object key of the git history bundle, if one was stored. */
  historyObjectKey: z.string().nullable().optional(),
  historyTruncated: z.boolean().nullable().optional(),
});
export type RunSpec = z.infer<typeof RunSpecSchema>;

export const ModuleStatusUpdateSchema = z.object({
  status: AuditModuleStatusSchema,
  reasonCode: z.string().optional(),
  reason: z.string().optional(),
  errorKind: ErrorKindSchema.optional(),
  errorMessage: z.string().optional(),
  resultSummary: z.record(z.unknown()).optional(),
});
export type ModuleStatusUpdate = z.infer<typeof ModuleStatusUpdateSchema>;

export const ModuleStatusResponseSchema = z.object({ cancelRequested: z.boolean() });
export type ModuleStatusResponse = z.infer<typeof ModuleStatusResponseSchema>;

export const HeartbeatRequestSchema = z.object({ moduleId: z.string().optional() });
export type HeartbeatRequest = z.infer<typeof HeartbeatRequestSchema>;

export const FinishRequestSchema = z.object({
  orchestrationFailed: z.boolean().optional(),
  errorMessage: z.string().optional(),
});
export type FinishRequest = z.infer<typeof FinishRequestSchema>;

export const DetectResultRequestSchema = z.object({
  snapshotId: z.string().uuid(),
  detectorVersion: z.string(),
  detected: DetectionResultSchema,
});
export type DetectResultRequest = z.infer<typeof DetectResultRequestSchema>;

// ---- Queues ----

export const DETECT_QUEUE = 'detect';
export const AUDIT_RUN_QUEUE = 'audit-run';

export interface DetectJobData {
  snapshotId: string;
  orgId: string;
  objectKey: string;
  workerToken: string;
}

export interface AuditRunJobData {
  auditId: string;
  orgId: string;
  workerToken: string;
}
