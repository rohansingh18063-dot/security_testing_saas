// Findings API contract (Sprint 4): worker ingest request + public DTOs.
// Error messages produced here NEVER echo the offending value (it may be a secret).

import { z } from 'zod';
import { CheckOutcomeSchema, NormalizedFindingSchema, SeveritySchema, ConfidenceSchema } from './schemas.js';
import { containsLikelySecret, isMaskedSnippet } from './mask.js';

export const MAX_FINDINGS_PER_INGEST = 5000;

export const FindingsIngestRequestSchema = z
  .object({
    moduleId: z.string().min(1),
    scanner: z.string().min(1),
    scannerVersion: z.string().min(1),
    findings: z.array(NormalizedFindingSchema).max(MAX_FINDINGS_PER_INGEST),
  })
  .strict()
  .superRefine((req, ctx) => {
    req.findings.forEach((f, i) => {
      // The package field belongs to dependency findings only (request and finding both module 05).
      if (f.package !== undefined && (req.moduleId !== '05' || f.moduleId !== '05')) {
        ctx.addIssue({ code: 'custom', path: ['findings', i, 'package'], message: 'package details are only allowed for module 05' });
      }
      // Applies to the request's module and to any finding that claims module 06.
      if (req.moduleId !== '06' && f.moduleId !== '06') return;
      const bad = (field: string, message: string) =>
        ctx.addIssue({ code: 'custom', path: ['findings', i, field], message });
      if (f.evidence?.masked !== true) bad('evidence', 'secret evidence must be flagged masked');
      if (!isMaskedSnippet(f.evidence?.snippet)) bad('evidence', 'secret evidence must be the fixed mask');
      if (f.raw !== undefined) bad('raw', 'raw scanner output is not allowed for secret findings');
      // Rule ids are short slugs (gitleaks rule names); anything else could carry scanned text.
      if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(f.ruleId)) bad('ruleId', 'rule id has an unexpected format');
      if (f.fingerprint !== undefined) bad('fingerprint', 'fingerprints are not allowed for secret findings');
      if (containsLikelySecret(f.title)) bad('title', 'title looks like it contains a credential');
      if (containsLikelySecret(f.description ?? '')) bad('description', 'description looks like it contains a credential');
    });
  });
export type FindingsIngestRequest = z.infer<typeof FindingsIngestRequestSchema>;

export interface FindingDto {
  id: string;
  auditId: string;
  moduleId: string;
  ruleId: string;
  title: string;
  severity: z.infer<typeof SeveritySchema>;
  confidence: z.infer<typeof ConfidenceSchema>;
  filePath: string | null;
  line: number | null;
  /** Always a fixed mask for module 06; null when the finding has no evidence. */
  evidenceMasked: string | null;
  cwe: string[];
  detectedAt: string; // ISO 8601
}

export interface SecretsCheckDto {
  checkId: 'secrets_in_files' | 'secrets_in_git_history';
  name: string;
  outcome: z.infer<typeof CheckOutcomeSchema>;
  reasonCode: string | null;
  reason: string | null;
}

export interface SecretsProjectDto {
  projectId: string;
  projectName: string;
  auditId: string | null;
  auditFinishedAt: string | null;
  checks: SecretsCheckDto[];
  findings: FindingDto[];
  summary: { total: number; bySeverity: Record<string, number> };
}

export interface SecuritySecretsResponse {
  projects: SecretsProjectDto[];
}

export interface FindingsListResponse {
  findings: FindingDto[];
}
