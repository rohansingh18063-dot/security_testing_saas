// Stack detection result (Sprint 3). Produced by @audit/detector, stored in snapshot_detections,
// shown by the StackCard and used by buildAuditPlan to decide module applicability.
// Evidence arrays hold relative file paths, at most 5 each.

import { z } from 'zod';

export const DetectionConfidenceSchema = z.enum(['high', 'medium', 'low']);
export type DetectionConfidence = z.infer<typeof DetectionConfidenceSchema>;

const EvidenceSchema = z.array(z.string()).max(5);

export const DetectedLanguageSchema = z.object({
  /** Lowercase: 'javascript' | 'typescript' | 'python'. Other languages go to `unsupported`. */
  name: z.string(),
  fileCount: z.number().int().nonnegative(),
  confidence: DetectionConfidenceSchema,
  evidence: EvidenceSchema,
});

export const DetectedFrameworkSchema = z.object({
  name: z.string(),
  language: z.string(),
  confidence: DetectionConfidenceSchema,
  evidence: EvidenceSchema,
});

export const DetectedPackageManagerSchema = z.object({
  name: z.string(),
  evidence: EvidenceSchema,
});

export const DetectedInfraSchema = z.object({
  docker: z.boolean(),
  dockerCompose: z.boolean(),
  terraform: z.boolean(),
  kubernetes: z.boolean(),
  githubActions: z.boolean(),
  evidence: EvidenceSchema,
});

export const ProjectTypeSchema = z.enum(['web-app', 'api', 'library', 'cli', 'unknown']);
export type ProjectType = z.infer<typeof ProjectTypeSchema>;

export const DetectionResultSchema = z.object({
  detectorVersion: z.string(),
  languages: z.array(DetectedLanguageSchema),
  frameworks: z.array(DetectedFrameworkSchema),
  packageManagers: z.array(DetectedPackageManagerSchema),
  infra: DetectedInfraSchema,
  monorepo: z.object({ isMonorepo: z.boolean(), workspaces: z.array(z.string()) }),
  projectType: ProjectTypeSchema,
  stats: z.object({
    filesScanned: z.number().int().nonnegative(),
    filesSkipped: z.number().int().nonnegative(),
  }),
  /** Detected but not supported yet (e.g. go, java). Never silently dropped (Doc 09 honesty rule). */
  unsupported: z.array(z.object({ name: z.string(), reason: z.string(), evidence: EvidenceSchema })),
  /** Things the detector saw but could not classify. */
  unknown: z.array(z.object({ note: z.string() })),
});
export type DetectionResult = z.infer<typeof DetectionResultSchema>;
