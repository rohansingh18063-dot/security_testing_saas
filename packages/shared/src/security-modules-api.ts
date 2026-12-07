// Contract for the code-scanning security pages (module 01 AppSec, module 13 Infrastructure).
// Same shape as the Secrets page response (findings-api.ts) so the web can share components.
// These modules carry no secret values; findings are still only the fields of FindingDto.

import { z } from 'zod';
import { CheckOutcomeSchema } from './schemas.js';
import type { FindingDto } from './findings-api.js';

export const APPSEC_MODULE_ID = '01';
export const INFRA_MODULE_ID = '13';

export const APPSEC_CHECK_ID = 'appsec_static_rules';
export const INFRA_CHECK_ID = 'infra_misconfig';

/** Resource kinds the Infrastructure page groups by (derived from the finding's file name). */
export const INFRA_RESOURCE_KINDS = ['Dockerfile', 'Docker Compose', 'Kubernetes', 'Terraform', 'CI', 'Other'] as const;
export type InfraResourceKind = (typeof INFRA_RESOURCE_KINDS)[number];

export interface ModuleCheckDto {
  checkId: string;
  name: string;
  outcome: z.infer<typeof CheckOutcomeSchema>;
  reasonCode: string | null;
  reason: string | null;
}

export interface SecurityFindingGroupDto {
  /** Stable key, e.g. 'A03' (OWASP), 'cwe-79', 'none', or 'Dockerfile'. */
  key: string;
  /** Plain-language label shown in the UI. */
  label: string;
  count: number;
}

export interface SecurityModuleProjectDto {
  projectId: string;
  projectName: string;
  auditId: string | null;
  auditFinishedAt: string | null;
  checks: ModuleCheckDto[];
  findings: FindingDto[];
  groups: SecurityFindingGroupDto[];
  summary: { total: number; bySeverity: Record<string, number> };
}

export interface SecurityModuleResponse {
  moduleId: string;
  projects: SecurityModuleProjectDto[];
}

/** Query for both endpoints. projectId is optional; when present it must be a UUID. */
export const SecurityModuleQuerySchema = z.object({ projectId: z.string().uuid().optional() }).strict();
export type SecurityModuleQuery = z.infer<typeof SecurityModuleQuerySchema>;
