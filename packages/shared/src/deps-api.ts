// Dependencies API contract (Sprint 5, module 05): worker ingest requests + public DTOs.
// Package names and paths come from scanned (untrusted) projects: every string is length-capped
// and paths are checked to be relative. Error messages never echo the offending value.

import { z } from 'zod';
import { CheckOutcomeSchema, SeveritySchema } from './schemas.js';
import type { DbFreshnessLevel, UpgradePlanItem, summarizeLicenses } from './deps.js';

export const MAX_PACKAGES_PER_INGEST = 20000;
export const MAX_SBOM_BYTES = 52428800; // 50 MiB, mirrors the audit_artifacts CHECK constraint

/** Relative path inside the scanned workspace: forward slashes, no '..', no leading '/', no drive letter. */
const RelPathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.startsWith('/') && !p.includes('\\') && !p.includes('\0') && !/^[A-Za-z]:/.test(p), {
    message: 'path must be relative',
  })
  .refine((p) => !p.split('/').includes('..'), { message: 'path must not contain ..' });

const ShortStr = (max: number) => z.string().min(1).max(max);

export const DependencyIngestRequestSchema = z
  .object({
    moduleId: z.literal('05'),
    scanner: ShortStr(100),
    scannerVersion: ShortStr(100),
    db: z
      .object({
        updatedAt: z.string().max(64).nullable(),
        downloadedAt: z.string().max(64).nullable(),
        version: z.number().int().nullable(),
      })
      .strict(),
    ecosystems: z
      .array(
        z
          .object({
            name: ShortStr(40),
            manifests: z.array(RelPathSchema).max(500),
            lockfiles: z.array(RelPathSchema).max(500),
            assessed: z.boolean(),
            reasonCode: z.string().max(60).optional(),
            packageCount: z.number().int().min(0).max(MAX_PACKAGES_PER_INGEST),
          })
          .strict(),
      )
      .max(20),
    packages: z
      .array(
        z
          .object({
            ecosystem: ShortStr(40),
            name: ShortStr(300),
            version: ShortStr(200),
            relationship: z.enum(['direct', 'indirect', 'unknown']),
            licenses: z.array(z.string().max(200)).max(20),
            file: RelPathSchema,
          })
          .strict(),
      )
      .max(MAX_PACKAGES_PER_INGEST),
  })
  .strict();
export type DependencyIngestRequest = z.infer<typeof DependencyIngestRequestSchema>;

export const ArtifactRegisterRequestSchema = z
  .object({
    kind: z.literal('sbom_cyclonedx'),
    sizeBytes: z.number().int().min(0).max(MAX_SBOM_BYTES),
    sha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
    objectKey: z.string().min(1).max(512),
  })
  .strict();
export type ArtifactRegisterRequest = z.infer<typeof ArtifactRegisterRequestSchema>;

// ---- Public DTOs (GET /v1/security/dependencies, /v1/audits/:id/dependencies) ----


export interface DbFreshnessDto {
  updatedAt: string | null;
  downloadedAt: string | null;
  ageDays: number | null;
  level: DbFreshnessLevel;
}

export interface DependencyDto {
  ecosystem: string;
  name: string;
  version: string;
  relationship: 'direct' | 'indirect' | 'unknown';
  licenses: string[];
  file: string;
}

export interface DependenciesListResponse {
  packages: DependencyDto[];
  total: number;
}

export interface VulnItemDto {
  /** Finding id. */
  id: string;
  /** Vulnerability id (CVE-... / GHSA-...), stored as the finding's rule id. */
  advisoryId: string;
  title: string;
  severity: z.infer<typeof SeveritySchema>;
  ecosystem: string;
  name: string;
  installedVersion: string;
  fixedVersion: string | null;
  file: string | null;
  cwe: string[];
  cvssScore: number | null;
}

export interface DependenciesCheckDto {
  checkId: 'dependency_inventory' | 'known_vulnerabilities' | 'licenses' | 'lockfiles';
  name: string;
  outcome: z.infer<typeof CheckOutcomeSchema>;
  reasonCode: string | null;
  reason: string | null;
}

export interface DependenciesProjectDto {
  projectId: string;
  projectName: string;
  auditId: string | null;
  auditFinishedAt: string | null;
  db: DbFreshnessDto | null;
  checks: DependenciesCheckDto[];
  ecosystems: {
    name: string;
    manifests: string[];
    lockfiles: string[];
    assessed: boolean;
    reasonCode: string | null;
    packageCount: number;
  }[];
  inventory: { total: number; direct: number; byEcosystem: Record<string, number> };
  /** `total` is the full count; `items` is capped (500) by the API. */
  vulnerabilities: { total: number; bySeverity: Record<string, number>; items: VulnItemDto[] };
  upgradePlan: UpgradePlanItem[];
  licenses: ReturnType<typeof summarizeLicenses>;
  sbom: { available: boolean; sizeBytes: number | null; sha256: string | null };
}

export interface SecurityDependenciesResponse {
  projects: DependenciesProjectDto[];
}
