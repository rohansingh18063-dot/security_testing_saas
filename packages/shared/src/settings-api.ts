// Settings, retention and audit-log API contract (workstream F). Pure zod + types.

import { z } from 'zod';
import { LlmPolicySchema } from './audit-plan.js';
import { RoleSchema } from './auth.js';

export const OrgPolicyDtoSchema = z.object({
  modeBEnabled: z.boolean(),
  liveScansEnabled: z.boolean(),
  llmPolicy: LlmPolicySchema,
  /** null = no AI budget set. 0 is a real value (spend nothing). */
  monthlyAiBudgetCents: z.number().int().nonnegative().nullable(),
  /** 0 = delete the raw source as soon as an audit finishes. Default 30. */
  sourceRetentionDays: z.number().int().min(0).max(3650),
  reportRetentionDays: z.number().int().min(1).max(3650),
});
export type OrgPolicyDto = z.infer<typeof OrgPolicyDtoSchema>;

/** PUT /v1/org/policy: any subset, at least one field, unknown keys rejected. */
export const OrgPolicyUpdateRequestSchema = OrgPolicyDtoSchema.partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field is required' });
export type OrgPolicyUpdateRequest = z.infer<typeof OrgPolicyUpdateRequestSchema>;

export const MemberDtoSchema = z.object({ userId: z.string().uuid(), email: z.string().email(), role: RoleSchema });
export type MemberDto = z.infer<typeof MemberDtoSchema>;
export interface MembersResponse {
  members: MemberDto[];
}

export interface AuditLogEntryDto {
  id: string;
  at: string; // ISO 8601
  action: string;
  actorUserId: string | null;
  targetType: string | null;
  targetId: string | null;
  summary: string;
}
export interface AuditLogListResponse {
  entries: AuditLogEntryDto[];
  total: number;
}

/** GET /v1/audit-log query. Dates are ISO 8601; coerce handles the string query params. */
export const AuditLogQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  action: z.string().min(1).max(100).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});
export type AuditLogQuery = z.infer<typeof AuditLogQuerySchema>;

/** POST /v1/projects/:id/delete-source. The API compares confirmName with the exact project name. */
export const DeleteSourceRequestSchema = z.object({ confirmName: z.string().min(1).max(200) }).strict();
export type DeleteSourceRequest = z.infer<typeof DeleteSourceRequestSchema>;

/** BullMQ queue for source deletion jobs. */
export const DELETION_QUEUE = 'deletion';

/**
 * Job payload. Deliberately holds no object keys: the worker reads the keys to delete from the internal endpoint
 * using workerToken, so a forged job cannot point it at another file.
 */
export interface DeleteJobData {
  deletionId: string;
  orgId: string;
  projectId: string;
  workerToken: string;
}
