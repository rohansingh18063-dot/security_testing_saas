import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { ProjectDto, UploadDto } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import type { CreateProjectBody } from './projects.dto';
import {
  insertAudit,
  toProjectDto,
  toUploadDto,
  UPLOAD_COLUMNS,
  type ProjectRow,
  type UploadRow,
} from './projects.mappers';

// Latest upload via LATERAL (uses the (org_id, project_id, created_at desc) index); snapshot via
// projects.last_snapshot_id. RLS filters every table, so no cross-tenant row can join in.
const PROJECT_SELECT = `
  SELECT p.id, p.name, p.description, p.source_type, p.created_at,
         u.id AS u_id, u.project_id AS u_project_id, u.status AS u_status,
         u.original_filename AS u_filename, u.size_bytes AS u_size,
         encode(u.sha256, 'hex') AS u_sha, u.rejection_code AS u_rejection_code,
         u.rejection_detail AS u_rejection_detail, u.created_at AS u_created_at,
         s.id AS s_id, encode(s.content_hash, 'hex') AS s_hash, s.file_count AS s_file_count,
         s.total_bytes AS s_total_bytes, s.created_at AS s_created_at
    FROM projects p
    LEFT JOIN LATERAL (
      SELECT * FROM uploads WHERE project_id = p.id ORDER BY created_at DESC LIMIT 1
    ) u ON true
    LEFT JOIN snapshots s ON s.id = p.last_snapshot_id
   WHERE p.archived_at IS NULL`;

const UNIQUE_VIOLATION = '23505';

@Injectable()
export class ProjectsService {
  constructor(private readonly db: DbService) {}

  async create(user: AuthUser, body: CreateProjectBody): Promise<ProjectDto> {
    try {
      return await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO projects (org_id, name, description, source_type, created_by)
           VALUES ($1, $2, $3, 'zip', $4) RETURNING id`,
          [user.orgId, body.name, body.description ?? null, user.userId],
        );
        const id = ins.rows[0]!.id;
        await insertAudit(client, user, 'project.created', 'project', id);
        const res = await client.query<ProjectRow>(`${PROJECT_SELECT} AND p.id = $1`, [id]);
        return toProjectDto(res.rows[0]!);
      });
    } catch (err) {
      // unique (org_id, lower(name)) where archived_at is null
      if ((err as { code?: string })?.code === UNIQUE_VIOLATION) {
        throw new ConflictException({
          code: 'project_name_taken',
          message: 'A project with this name already exists. Choose a different name.',
        });
      }
      throw err;
    }
  }

  async list(user: AuthUser): Promise<{ projects: ProjectDto[] }> {
    const rows = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<ProjectRow>(`${PROJECT_SELECT} ORDER BY p.created_at DESC LIMIT 500`);
      return res.rows;
    });
    return { projects: rows.map(toProjectDto) };
  }

  async get(user: AuthUser, projectId: string): Promise<ProjectDto> {
    const row = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<ProjectRow>(`${PROJECT_SELECT} AND p.id = $1`, [projectId]);
      return res.rows[0];
    });
    // A project of another org is invisible under RLS, so it is indistinguishable from a missing one.
    if (!row) throw new NotFoundException('Project not found');
    return toProjectDto(row);
  }

  async listUploads(user: AuthUser, projectId: string): Promise<{ uploads: UploadDto[] }> {
    const rows = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const proj = await client.query('SELECT 1 FROM projects WHERE id = $1 AND archived_at IS NULL', [projectId]);
      if (proj.rows.length === 0) return null;
      const res = await client.query<UploadRow>(
        `SELECT ${UPLOAD_COLUMNS} FROM uploads u WHERE u.project_id = $1 ORDER BY u.created_at DESC LIMIT 100`,
        [projectId],
      );
      return res.rows;
    });
    if (!rows) throw new NotFoundException('Project not found');
    return { uploads: rows.map(toUploadDto) };
  }

  async getUpload(user: AuthUser, uploadId: string): Promise<UploadDto> {
    const row = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<UploadRow>(`SELECT ${UPLOAD_COLUMNS} FROM uploads u WHERE u.id = $1`, [
        uploadId,
      ]);
      return res.rows[0];
    });
    if (!row) throw new NotFoundException('Upload not found');
    return toUploadDto(row);
  }
}
