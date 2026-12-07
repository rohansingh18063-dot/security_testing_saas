import { BadRequestException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AuditLogEntryDto, AuditLogListResponse } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { toCsv } from './settings-csv';

const MAX_EXPORT_ROWS = 10_000;

const DateOrDay = z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));

/** Query strings are text, so numbers are coerced. */
const AuditLogQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  // Action names look like 'policy.updated' / 'finding.acknowledge'; a strict charset keeps odd input out.
  action: z.string().min(1).max(100).regex(/^[a-z0-9_.:-]+$/i).optional(),
  from: DateOrDay.optional(),
  to: DateOrDay.optional(),
});
export type AuditLogQuery = z.infer<typeof AuditLogQuerySchema>;

type Row = {
  id: string;
  created_at: Date;
  action: string;
  actor_user_id: string | null;
  resource_type: string | null;
  resource_id: string | null;
};

export function parseAuditLogQuery(raw: Record<string, unknown>): AuditLogQuery {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (v !== undefined && v !== '') clean[k] = v;
  const res = AuditLogQuerySchema.safeParse(clean);
  if (!res.success) {
    const details = res.error.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; ');
    throw new BadRequestException(`Invalid request: ${details}`);
  }
  return res.data;
}

/**
 * Plain-language summary built only from the action name and the resource type. audit_log.metadata, ip and
 * user_agent are NEVER returned: metadata can hold free text, and the log view must not leak secrets.
 */
export function summarize(action: string, resourceType: string | null): string {
  const what = action.replace(/[._]/g, ' ');
  return resourceType ? `${what} (${resourceType.replace(/_/g, ' ')})` : what;
}

export function toEntry(r: Row): AuditLogEntryDto {
  return {
    id: r.id,
    at: r.created_at.toISOString(),
    action: r.action,
    actorUserId: r.actor_user_id,
    targetType: r.resource_type,
    targetId: r.resource_id,
    summary: summarize(r.action, r.resource_type),
  };
}

@Injectable()
export class AuditLogService {
  constructor(private readonly db: DbService) {}

  private where(q: AuditLogQuery): { sql: string; params: unknown[] } {
    // org_id is also enforced by RLS; the explicit predicate keeps the (org_id, created_at) index usable.
    const conds = ['org_id = $1::uuid'];
    const params: unknown[] = [];
    if (q.action) {
      params.push(q.action);
      conds.push(`action = $${params.length + 1}::text`);
    }
    if (q.from) {
      params.push(q.from);
      conds.push(`created_at >= $${params.length + 1}::timestamptz`);
    }
    if (q.to) {
      params.push(q.to);
      // A bare date means "through the end of that day".
      const bare = /^\d{4}-\d{2}-\d{2}$/.test(q.to);
      conds.push(
        bare
          ? `created_at < ($${params.length + 1}::date + 1)::timestamptz`
          : `created_at <= $${params.length + 1}::timestamptz`,
      );
    }
    return { sql: conds.join(' AND '), params };
  }

  async list(user: AuthUser, q: AuditLogQuery): Promise<AuditLogListResponse> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const w = this.where(q);
      const args = [user.orgId, ...w.params];
      const total = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM audit_log WHERE ${w.sql}`, args);
      const rows = await client.query<Row>(
        `SELECT id, created_at, action, actor_user_id, resource_type, resource_id
           FROM audit_log WHERE ${w.sql}
          ORDER BY created_at DESC, id DESC
          LIMIT ${q.limit} OFFSET ${q.offset}`,
        args,
      );
      return { entries: rows.rows.map(toEntry), total: Number(total.rows[0]?.n ?? 0) };
    });
  }

  /** Newest first, capped at MAX_EXPORT_ROWS. The export itself is recorded in the log. */
  async exportCsv(user: AuthUser, q: AuditLogQuery): Promise<string> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const w = this.where(q);
      const res = await client.query<Row>(
        `SELECT id, created_at, action, actor_user_id, resource_type, resource_id
           FROM audit_log WHERE ${w.sql}
          ORDER BY created_at DESC, id DESC
          LIMIT ${MAX_EXPORT_ROWS}`,
        [user.orgId, ...w.params],
      );
      await client.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, metadata)
         VALUES ($1::uuid, $2::uuid, 'audit_log.exported', 'audit_log', $3::jsonb)`,
        [user.orgId, user.userId, JSON.stringify({ rows: res.rows.length })],
      );
      return toCsv(
        ['id', 'at', 'action', 'actor_user_id', 'target_type', 'target_id', 'summary'],
        res.rows.map((r) => {
          const e = toEntry(r);
          return [e.id, e.at, e.action, e.actorUserId, e.targetType, e.targetId, e.summary];
        }),
      );
    });
  }
}
