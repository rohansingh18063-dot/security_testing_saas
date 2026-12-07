// Audit compare API contract (Sprint 6+, workstream E). GET /v1/audit-compare?base=<uuid>&head=<uuid>.

import { z } from 'zod';
import type { AuditSummaryDto } from './audit-api.js';
import type { FindingSummaryDto } from './findings-engine-api.js';

/** Maximum items returned per list (new, resolved, regressed). `truncated` is set when any list was cut. */
export const COMPARE_ITEM_CAP = 500;

export const AuditCompareQuerySchema = z
  .object({
    base: z.string().uuid(),
    head: z.string().uuid(),
  })
  .strict()
  .refine((q) => q.base.toLowerCase() !== q.head.toLowerCase(), {
    message: 'base and head must be different audits',
    path: ['head'],
  });
export type AuditCompareQuery = z.infer<typeof AuditCompareQuerySchema>;

/** Status text of a module in one audit, or this marker when the module is not part of that audit. */
export const COMPARE_MODULE_ABSENT = 'not_in_audit';

export interface AuditCompareCoverageChange {
  moduleId: string;
  name: string;
  /** audit_modules.status in the base audit, or COMPARE_MODULE_ABSENT. */
  from: string;
  /** audit_modules.status in the head audit, or COMPARE_MODULE_ABSENT. */
  to: string;
}

export interface AuditCompareResponse {
  base: AuditSummaryDto;
  head: AuditSummaryDto;
  /** Seen in head, not in base, and never verified fixed before head. */
  new: FindingSummaryDto[];
  /** Seen in base, not in head, and the finding's module completed in head. */
  resolved: FindingSummaryDto[];
  /** Seen in head, not in base, and verified fixed (event 'verified') before head started. */
  regressed: FindingSummaryDto[];
  /** Findings seen in both audits. */
  unchangedCount: number;
  coverageChanges: AuditCompareCoverageChange[];
  truncated: boolean;
}
