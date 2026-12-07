// Findings engine API contract (Sprint 6, workstream A). Distinct from findings-api.ts (Sprint 4 per-audit DTOs):
// these describe the project-level, de-duplicated findings with lifecycle.

import { z } from 'zod';
import { ConfidenceSchema, SeveritySchema } from './schemas.js';
import { FINDING_ACTIONS, FINDING_STATUSES } from './finding-lifecycle.js';
import type { SeverityBasis } from './severity.js';

export const FindingStatusSchema = z.enum(FINDING_STATUSES);
export const FindingActionSchema = z.enum(FINDING_ACTIONS);

export const FindingListQuerySchema = z
  .object({
    projectId: z.string().uuid().optional(),
    moduleId: z.string().min(1).max(10).optional(),
    severity: SeveritySchema.optional(),
    status: FindingStatusSchema.optional(),
    standard: z.string().min(1).max(100).optional(),
    q: z.string().min(1).max(200).optional(),
    // Query strings arrive as text, hence coerce.
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();
export type FindingListQuery = z.infer<typeof FindingListQuerySchema>;

export interface FindingSummaryDto {
  id: string;
  projectId: string;
  projectName: string;
  moduleId: string;
  ruleId: string;
  title: string;
  severity: z.infer<typeof SeveritySchema>;
  confidence: z.infer<typeof ConfidenceSchema>;
  status: z.infer<typeof FindingStatusSchema>;
  filePath: string | null;
  line: number | null;
  firstDetectedAt: string; // ISO 8601
  lastDetectedAt: string;
  standards: { owaspTop10: string[] };
}

export interface FindingListResponse {
  findings: FindingSummaryDto[];
  total: number;
}

export interface FindingEventDto {
  id: string; // bigserial serialised as string
  type: string;
  actorUserId: string | null;
  justification: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface FindingDetailDto extends FindingSummaryDto {
  description: string | null;
  severityBasis: SeverityBasis;
  cwe: string[];
  package: {
    ecosystem: string;
    name: string;
    installedVersion: string;
    fixedVersion: string | null;
  } | null;
  occurrences: { auditId: string; filePath: string | null; line: number | null; detectedAt: string }[];
  events: FindingEventDto[];
  reopenCount: number;
  acceptedUntil: string | null;
}

const IsoDateSchema = z.union([
  z.string().datetime({ offset: true }),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected an ISO date'),
]);

export const FindingActionRequestSchema = z
  .object({
    justification: z.string().trim().min(10).max(2000).optional(),
    expiresAt: IsoDateSchema.optional(),
  })
  .strict();
export type FindingActionRequest = z.infer<typeof FindingActionRequestSchema>;

export const BulkAcknowledgeRequestSchema = z
  .object({ ids: z.array(z.string().uuid()).min(1).max(200) })
  .strict();
export type BulkAcknowledgeRequest = z.infer<typeof BulkAcknowledgeRequestSchema>;
