import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  MAX_ACTIVE_SUPPRESSIONS_PER_PROJECT,
  suppressionStatus,
  type SuppressionCreateRequest,
  type SuppressionDto,
  type SuppressionListResponse,
} from '@audit/shared';
import type { PoolClient } from 'pg';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';

interface SuppressionRow {
  id: string;
  project_id: string;
  project_name: string;
  scope: 'finding' | 'rule_in_path';
  fingerprint: string | null;
  rule_id: string | null;
  path_glob: string | null;
  reason: string;
  expires_at: Date | string | null;
  created_by: string;
  created_at: Date | string;
}

const COLUMNS = `s.id, s.project_id, p.name AS project_name, s.scope, s.fingerprint, s.rule_id, s.path_glob,
       s.reason, s.expires_at, s.created_by, s.created_at`;

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

export function toSuppressionDto(r: SuppressionRow, nowMs: number = Date.now()): SuppressionDto {
  const expiresAt = r.expires_at === null ? null : iso(r.expires_at);
  return {
    id: r.id,
    projectId: r.project_id,
    projectName: r.project_name,
    scope: r.scope,
    fingerprint: r.fingerprint,
    ruleId: r.rule_id,
    pathGlob: r.path_glob,
    reason: r.reason,
    expiresAt,
    createdBy: r.created_by,
    createdAt: iso(r.created_at),
    // Evaluated when read, never stored (a stored flag would go stale).
    status: suppressionStatus(expiresAt, nowMs),
  };
}

/**
 * Suppressions CRUD. There is no delete: the table grants audit_app no DELETE, and "revoke" means moving
 * expires_at to now. Tenant data only through withTenant (RLS); every value is a bound parameter. The creator
 * (created_by) always comes from the session, never from the request. Reasons are not copied into audit_log
 * (same convention as finding justifications): they stay in the suppressions row.
 */
@Injectable()
export class SuppressionsService {
  constructor(private readonly db: DbService) {}

  async list(user: AuthUser, projectId?: string): Promise<SuppressionListResponse> {
    const rows = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (client) =>
      client.query<SuppressionRow>(
        `SELECT ${COLUMNS}
           FROM suppressions s JOIN projects p ON p.id = s.project_id
          WHERE ($1::uuid IS NULL OR s.project_id = $1::uuid)
          ORDER BY s.created_at DESC, s.id
          LIMIT 500`,
        [projectId ?? null],
      ),
    );
    return { suppressions: rows.rows.map((r) => toSuppressionDto(r)) };
  }

  async create(user: AuthUser, body: SuppressionCreateRequest): Promise<SuppressionDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      let projectId = body.projectId ?? null;
      let fingerprint: string | null = body.fingerprint ?? null;

      if (body.scope === 'finding' && body.findingId !== undefined) {
        // The UI knows finding ids, not fingerprints. A finding of another org is invisible (RLS) -> 404.
        const f = await client.query<{ project_id: string; fingerprint: string }>(
          'SELECT project_id, fingerprint FROM findings WHERE id = $1::uuid',
          [body.findingId],
        );
        const found = f.rows[0];
        if (!found) throw new NotFoundException('Finding not found');
        if (projectId !== null && projectId !== found.project_id) throw new NotFoundException('Finding not found');
        projectId = found.project_id;
        fingerprint = found.fingerprint;
      }

      // The schema guarantees projectId is set by here; check anyway before it reaches SQL.
      if (projectId === null) throw new NotFoundException('Project not found');
      const proj = await client.query('SELECT 1 FROM projects WHERE id = $1::uuid AND archived_at IS NULL', [projectId]);
      if ((proj.rowCount ?? 0) === 0) throw new NotFoundException('Project not found');

      // Keep the finish hook's read bounded (it loads at most this many active suppressions).
      const active = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM suppressions
          WHERE project_id = $1::uuid AND (expires_at IS NULL OR expires_at > now())`,
        [projectId],
      );
      if ((active.rows[0]?.n ?? 0) >= MAX_ACTIVE_SUPPRESSIONS_PER_PROJECT) {
        throw new ConflictException(
          `This project already has ${MAX_ACTIVE_SUPPRESSIONS_PER_PROJECT} active suppressions. Let some expire first.`,
        );
      }

      const ins = await client.query<{ id: string }>(
        `INSERT INTO suppressions
           (org_id, project_id, scope, fingerprint, rule_id, path_glob, reason, expires_at, created_by)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8::timestamptz, $9::uuid)
         RETURNING id`,
        [
          user.orgId,
          projectId,
          body.scope,
          fingerprint,
          body.scope === 'rule_in_path' ? (body.ruleId ?? null) : null,
          body.scope === 'rule_in_path' ? (body.pathGlob ?? null) : null,
          body.reason, // already trimmed by the schema
          body.expiresAt ?? null,
          user.userId,
        ],
      );
      const id = ins.rows[0]!.id;
      await this.audit(client, user, 'suppression.create', id, {
        projectId,
        scope: body.scope,
        hasExpiry: body.expiresAt !== undefined,
      });
      return this.load(client, id);
    });
  }

  /**
   * "Delete" = end now. Moves expires_at to now() (the database trigger allows only earlier-or-equal values).
   * Findings that this suppression accepted are not left accepted forever: their accepted_until is set to now so
   * the next audit's promotion step reopens them (only where the latest accept event of the finding is the one
   * this suppression wrote; a person's later decision is never overridden).
   */
  async expire(user: AuthUser, id: string): Promise<SuppressionDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const cur = await client.query<{ project_id: string }>(
        `UPDATE suppressions SET expires_at = now()
          WHERE id = $1::uuid AND (expires_at IS NULL OR expires_at > now())
          RETURNING project_id`,
        [id],
      );
      const row = cur.rows[0];
      if (!row) {
        const exists = await client.query('SELECT 1 FROM suppressions WHERE id = $1::uuid', [id]);
        if ((exists.rowCount ?? 0) === 0) throw new NotFoundException('Suppression not found');
        throw new ConflictException('This suppression has already ended');
      }
      const reopened = await client.query(
        `UPDATE findings f SET accepted_until = now()
          WHERE f.project_id = $2::uuid AND f.status = 'accepted_risk'
            AND (SELECT e.payload ->> 'suppressionId'
                   FROM finding_events e
                  WHERE e.finding_id = f.id AND e.type IN ('accept_risk', 'accepted_risk')
                  ORDER BY e.id DESC LIMIT 1) = $1::text`,
        [id, row.project_id],
      );
      await this.audit(client, user, 'suppression.expire', id, {
        projectId: row.project_id,
        findingsToReopen: reopened.rowCount ?? 0,
      });
      // The UPDATE above set expires_at = now() (database clock); status is derived from the app clock, which can
      // be a few ms behind and would still read 'active'. The suppression has just ended, so say so.
      return { ...(await this.load(client, id)), status: 'expired' };
    });
  }

  private async load(client: PoolClient, id: string): Promise<SuppressionDto> {
    const r = await client.query<SuppressionRow>(
      `SELECT ${COLUMNS} FROM suppressions s JOIN projects p ON p.id = s.project_id WHERE s.id = $1::uuid`,
      [id],
    );
    return toSuppressionDto(r.rows[0]!);
  }

  private async audit(
    client: PoolClient,
    user: AuthUser,
    action: string,
    id: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
       VALUES ($1::uuid, $2::uuid, $3, 'suppression', $4::uuid, $5::jsonb)`,
      [user.orgId, user.userId, action, id, JSON.stringify(metadata)],
    );
  }
}
