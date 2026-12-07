import type { PoolClient } from 'pg';
import type { ProjectDto, SnapshotDto, UploadDto, UploadStatus } from '@audit/shared';
import type { AuthUser } from '../auth';

/** Column list for uploads rows; sha256 is returned as hex so the DTO needs no Buffer handling. */
export const UPLOAD_COLUMNS = `u.id, u.project_id, u.status, u.original_filename, u.size_bytes,
  encode(u.sha256, 'hex') AS sha256_hex, u.rejection_code, u.rejection_detail, u.created_at`;

export type UploadRow = {
  id: string;
  project_id: string;
  status: UploadStatus;
  original_filename: string;
  size_bytes: string | number | null; // bigint arrives from pg as a string
  sha256_hex: string | null;
  rejection_code: string | null;
  rejection_detail: string | null;
  created_at: Date | string;
};

const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

export function toUploadDto(r: UploadRow): UploadDto {
  return {
    id: r.id,
    projectId: r.project_id,
    status: r.status,
    originalFilename: r.original_filename,
    sizeBytes: Number(r.size_bytes ?? 0),
    sha256Hex: r.sha256_hex,
    rejectionCode: (r.rejection_code ?? null) as UploadDto['rejectionCode'],
    rejectionDetail: r.rejection_detail,
    createdAt: iso(r.created_at),
  };
}

/** Flat row from the projects query with the latest upload and snapshot joined in (u_* / s_* aliases). */
export type ProjectRow = {
  id: string;
  name: string;
  description: string | null;
  source_type: 'zip' | 'github';
  created_at: Date | string;
  u_id: string | null;
  u_project_id: string | null;
  u_status: UploadStatus | null;
  u_filename: string | null;
  u_size: string | number | null;
  u_sha: string | null;
  u_rejection_code: string | null;
  u_rejection_detail: string | null;
  u_created_at: Date | string | null;
  s_id: string | null;
  s_hash: string | null;
  s_file_count: number | null;
  s_total_bytes: string | number | null;
  s_created_at: Date | string | null;
};

export function toProjectDto(r: ProjectRow): ProjectDto {
  const latestUpload: UploadDto | null =
    r.u_id && r.u_project_id && r.u_status && r.u_created_at
      ? toUploadDto({
          id: r.u_id,
          project_id: r.u_project_id,
          status: r.u_status,
          original_filename: r.u_filename ?? '',
          size_bytes: r.u_size,
          sha256_hex: r.u_sha,
          rejection_code: r.u_rejection_code,
          rejection_detail: r.u_rejection_detail,
          created_at: r.u_created_at,
        })
      : null;
  const snapshot: SnapshotDto | null =
    r.s_id && r.s_hash && r.s_created_at
      ? {
          id: r.s_id,
          contentHash: r.s_hash,
          fileCount: Number(r.s_file_count ?? 0),
          totalBytes: Number(r.s_total_bytes ?? 0),
          createdAt: iso(r.s_created_at),
        }
      : null;
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    sourceType: r.source_type,
    createdAt: iso(r.created_at),
    latestUpload,
    snapshot,
  };
}

/**
 * Append-only audit row. Metadata carries IDs and codes only: never file names, bytes or other
 * user-supplied content. Must run on a client from DbService.withTenant (RLS sets org context).
 */
export async function insertAudit(
  client: PoolClient,
  user: AuthUser,
  action: 'project.created' | 'upload.created' | 'upload.accepted' | 'upload.rejected',
  resourceType: 'project' | 'upload',
  resourceId: string,
  metadata: Record<string, string | number | null> = {},
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [user.orgId, user.userId, action, resourceType, resourceId, JSON.stringify(metadata)],
  );
}
