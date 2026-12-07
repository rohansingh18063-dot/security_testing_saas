// Zod schemas mirroring finding.ts exactly, plus the fixture ground-truth shape
// (fixtures/ground-truth.schema.json). Keep in sync with those sources.

import { z } from 'zod';
import type { FindingPackage, NormalizedFinding, ScannerResult } from './finding.js';
import { CHECK_OUTCOMES, REASON_CODES } from './outcome.js';

export const SeveritySchema = z.enum(['critical', 'high', 'medium', 'low', 'info']);
export const ConfidenceSchema = z.enum(['confirmed', 'likely', 'potential', 'fp_candidate']);
export const ScannerRunStatusSchema = z.enum(['completed', 'error', 'not_run']);
export const CheckOutcomeSchema = z.enum(CHECK_OUTCOMES);
export const ReasonCodeSchema = z.enum(REASON_CODES);

export const FindingPackageSchema = z
  .object({
    ecosystem: z.string().min(1).max(40),
    name: z.string().min(1).max(300),
    installedVersion: z.string().min(1).max(200),
    fixedVersion: z.string().max(200).nullable().optional(),
    advisoryIds: z.array(z.string().max(100)).max(50).optional(),
    cvssScore: z.number().min(0).max(10).nullable().optional(),
  })
  .strict() satisfies z.ZodType<FindingPackage>;

export const NormalizedFindingSchema = z
  .object({
    scanner: z.string(),
    scannerVersion: z.string(),
    ruleId: z.string(),
    moduleId: z.string(),
    title: z.string(),
    description: z.string().optional(),
    severity: SeveritySchema,
    confidence: ConfidenceSchema,
    file: z.string().optional(),
    line: z.number().int().optional(),
    endLine: z.number().int().optional(),
    cwe: z.array(z.string()).optional(),
    evidence: z.object({ snippet: z.string().optional(), masked: z.boolean() }).optional(),
    package: FindingPackageSchema.optional(),
    fingerprint: z.string().optional(),
    raw: z.unknown().optional(),
  })
  .strict() satisfies z.ZodType<NormalizedFinding>;

export const ScannerResultSchema = z
  .object({
    scanner: z.string(),
    scannerVersion: z.string(),
    moduleId: z.string(),
    status: ScannerRunStatusSchema,
    findings: z.array(NormalizedFindingSchema),
    error: z.string().optional(),
    startedAt: z.string(),
    finishedAt: z.string(),
  })
  .strict() satisfies z.ZodType<ScannerResult>;

// ---- Fixture ground truth (fixtures/ground-truth.schema.json) ----

export const GroundTruthIssueSchema = z
  .object({
    id: z.string(),
    moduleId: z.string(),
    category: z.string(),
    cwe: z.array(z.string()).optional(),
    file: z.string(),
    line: z.number().int().min(1).optional(),
    package: z.string().optional(),
    severity: SeveritySchema,
    confirmed: z.boolean(),
    notes: z.string().optional(),
  })
  .strict();

export const GroundTruthLookAlikeSchema = z
  .object({
    id: z.string(),
    moduleId: z.string(),
    file: z.string(),
    line: z.number().int().min(1),
    why: z.string(),
  })
  .strict();

export const GroundTruthSchema = z
  .object({
    fixture: z.string(),
    kind: z.enum(['vulnerable', 'safe']),
    language: z.enum(['javascript', 'typescript', 'python']),
    issues: z.array(GroundTruthIssueSchema),
    lookAlikes: z.array(GroundTruthLookAlikeSchema),
  })
  .strict();

export type GroundTruth = z.infer<typeof GroundTruthSchema>;
export type GroundTruthIssue = z.infer<typeof GroundTruthIssueSchema>;
export type GroundTruthLookAlike = z.infer<typeof GroundTruthLookAlikeSchema>;
