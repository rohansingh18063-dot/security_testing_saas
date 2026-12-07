import { z } from 'zod';
import { IngestManifestSchema, UploadStatusSchema } from './ingest.js';
import type { UploadStatus } from './ingest.js';
import type { RejectionCode } from './ingest.js';

export const ProjectCreateRequestSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).optional(),
});
export type ProjectCreateRequest = z.infer<typeof ProjectCreateRequestSchema>;

// Dates are ISO-8601 strings on the wire.
export interface SnapshotDto {
  id: string;
  contentHash: string;
  fileCount: number;
  totalBytes: number;
  createdAt: string;
  /** Phase 2 (GitHub): commit this snapshot was cloned from. */
  commitSha?: string | null;
  branch?: string | null;
}

export interface UploadDto {
  id: string;
  projectId: string;
  status: UploadStatus;
  originalFilename: string;
  sizeBytes: number;
  sha256Hex: string | null;
  rejectionCode: RejectionCode | null;
  rejectionDetail: string | null;
  createdAt: string;
}

export interface ProjectDto {
  id: string;
  name: string;
  description: string | null;
  sourceType: 'zip' | 'github';
  createdAt: string;
  latestUpload: UploadDto | null;
  snapshot: SnapshotDto | null;
  /** Phase 2 (GitHub): automatic sync on push. */
  autoSync?: boolean;
}

const SnapshotDtoSchema = z.object({
  id: z.string(),
  contentHash: z.string(),
  fileCount: z.number().int(),
  totalBytes: z.number().int(),
  createdAt: z.string(),
  commitSha: z.string().nullable().optional(),
  branch: z.string().nullable().optional(),
});

const UploadDtoSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  status: UploadStatusSchema,
  originalFilename: z.string(),
  sizeBytes: z.number(),
  sha256Hex: z.string().nullable(),
  rejectionCode: z.string().nullable(),
  rejectionDetail: z.string().nullable(),
  createdAt: z.string(),
});

const ProjectDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  sourceType: z.enum(['zip', 'github']),
  createdAt: z.string(),
  latestUpload: UploadDtoSchema.nullable(),
  snapshot: SnapshotDtoSchema.nullable(),
  autoSync: z.boolean().optional(),
});

export const ProjectListResponseSchema = z.object({
  projects: z.array(ProjectDtoSchema),
});
export type ProjectListResponse = z.infer<typeof ProjectListResponseSchema>;

/** Body the ingest worker posts to POST /v1/internal/ingest/result. */
export const IngestResultRequestSchema = z.object({
  uploadId: z.string().uuid(),
  status: z.enum(['accepted', 'rejected', 'error']),
  manifest: IngestManifestSchema.optional(),
  snapshot: z
    .object({
      objectKey: z.string().min(1),
      contentHash: z.string(),
      fileCount: z.number().int().nonnegative(),
      totalBytes: z.number().int().nonnegative(),
    })
    .optional(),
  avResult: z.enum(['clean', 'infected', 'not_run']),
  errorMessage: z.string().optional(),
});
export type IngestResultRequest = z.infer<typeof IngestResultRequestSchema>;

export const INGEST_QUEUE = 'ingest';

export type IngestJobData = {
  uploadId: string;
  orgId: string;
  objectKey: string;
  jobToken: string;
};
