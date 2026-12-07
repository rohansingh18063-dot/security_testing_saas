import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { z } from 'zod';
import {
  FINDING_ACTIONS,
  canTransitionFinding,
  type FindingActionRequestSchema,
  type FindingDetailDto,
  type FindingListQuerySchema,
  type FindingListResponse,
  type FindingStatus,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { toCsv } from './findings-csv';
import type { BulkAcknowledgeResponse, EventRow, FindingRow, OccurrenceRow } from './findings-engine.types';
import { SEVERITY_ORDER_SQL, toDetail, toSummary } from './findings.mapper';

export type FindingAction = (typeof FINDING_ACTIONS)[number];
export type FindingListQuery = z.infer<typeof FindingListQuerySchema>;
export type FindingActionRequest = z.infer<typeof FindingActionRequestSchema>;

/** Target status and event type of each manual action. verified_resolved is never a manual target. */
export const ACTION_TARGET: Record<FindingAction, { to: FindingStatus; eventType: string }> = {
  acknowledge: { to: 'acknowledged', eventType: 'acknowledged' },
  // Event types must match what findings_guard_update (migration 0010) looks for: 'accept_risk' / 'accepted_risk'
  // and 'false_positive', otherwise the guard rejects the status change.
  accept_risk: { to: 'accepted_risk', eventType: 'accept_risk' },
  false_positive: { to: 'false_positive', eventType: 'false_positive' },
  reopen: { to: 'reopened', eventType: 'reopened' },
};

const NEEDS_JUSTIFICATION: ReadonlySet<FindingAction> = new Set(['accept_risk', 'false_positive']);

const MAX_EXPORT_ROWS = 10_000;
const MAX_OCCURRENCES = 100;
const MAX_EVENTS = 200;

// Columns of the list view. Description and severity_basis are detail-only, so they are not read here.
const LIST_COLUMNS = `f.id, f.project_id, p.name AS project_name, f.module_id, f.rule_id, f.title,
       NULL::text AS description, f.severity, NULL::jsonb AS severity_basis, f.confidence, f.status,
       f.file_path, f.line, f.first_detected_at, f.last_detected_at, f.standards, f.cwe,
       f.package_ecosystem, f.package_name, f.installed_version, f.fixed_version, f.reopen_count, f.accepted_until`;

const DETAIL_COLUMNS = `f.id, f.project_id, p.name AS project_name, f.module_id, f.rule_id, f.title,
       f.description, f.severity, f.severity_basis, f.confidence, f.status,
       f.file_path, f.line, f.first_detected_at, f.last_detected_at, f.standards, f.cwe,
       f.package_ecosystem, f.package_name, f.installed_version, f.fixed_version, f.reopen_count, f.accepted_until`;

const ORDER = `${SEVERITY_ORDER_SQL}, f.last_detected_at DESC, f.id`;

/** Escapes LIKE metacharacters so user text is matched literally (used with ESCAPE '\'). */
export function escapeLikePattern(q: string): string {
  return q.replace(/[\\%_]/g, '\\$&');
}

/** Builds the WHERE clause for list and export. Values are always bound parameters. */
export function buildFilter(query: FindingListQuery): { where: string; params: unknown[] } {
  const params: unknown[] = [];
  const conds: string[] = [];
  const add = (sqlWithPlaceholder: (n: number) => string, value: unknown) => {
    params.push(value);
    conds.push(sqlWithPlaceholder(params.length));
  };
  if (query.projectId) add((n) => `f.project_id = $${n}::uuid`, query.projectId);
  if (query.moduleId) add((n) => `f.module_id = $${n}::text`, query.moduleId);
  if (query.severity) add((n) => `f.severity = $${n}::text`, query.severity);
  if (query.status) add((n) => `f.status = $${n}::text`, query.status);
  if (query.standard) add((n) => `f.standards->'owaspTop10' @> jsonb_build_array($${n}::text)`, query.standard);
  if (query.q && query.q.trim() !== '') {
    const pattern = `%${escapeLikePattern(query.q.trim().slice(0, 100))}%`;
    params.push(pattern);
    const n = params.length;
    conds.push(
      `(f.title ILIKE $${n} ESCAPE '\\' OR f.rule_id ILIKE $${n} ESCAPE '\\'
        OR f.file_path ILIKE $${n} ESCAPE '\\' OR f.package_name ILIKE $${n} ESCAPE '\\')`,
    );
  }
  return { where: conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '', params };
}

/** Trigger-raised exceptions (RAISE EXCEPTION = SQLSTATE P0001) mean an illegal transition lost a race. */
function isGuardViolation(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'P0001';
}

@Injectable()
export class FindingsService {
  constructor(private readonly db: DbService) {}

  async list(user: AuthUser, query: FindingListQuery): Promise<FindingListResponse> {
    const { where, params } = buildFilter(query);
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const total = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM findings f JOIN projects p ON p.id = f.project_id ${where}`,
        params,
      );
      const rows = await client.query<FindingRow>(
        `SELECT ${LIST_COLUMNS} FROM findings f JOIN projects p ON p.id = f.project_id ${where}
          ORDER BY ${ORDER}
          LIMIT $${params.length + 1}::int OFFSET $${params.length + 2}::int`,
        [...params, query.limit, query.offset],
      );
      return { findings: rows.rows.map(toSummary), total: total.rows[0]?.n ?? 0 };
    });
  }

  async detail(user: AuthUser, id: string): Promise<FindingDetailDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const d = await this.loadDetail(client, id);
      if (!d) throw new NotFoundException('Finding not found');
      return d;
    });
  }

  /**
   * Manual status change. Rules: illegal transition -> 409; accept_risk and false_positive need a
   * justification (400); expiresAt only for accept_risk and must be in the future (400). The event is
   * written before the status change because the database guard trigger checks the event trail.
   */
  async act(user: AuthUser, id: string, action: string, body: FindingActionRequest): Promise<FindingDetailDto> {
    if (!(FINDING_ACTIONS as readonly string[]).includes(action)) {
      throw new BadRequestException('Unknown action');
    }
    const act = action as FindingAction;
    const justification = body.justification?.trim() || null;
    if (NEEDS_JUSTIFICATION.has(act) && !justification) {
      throw new BadRequestException('A justification of at least 10 characters is required for this action');
    }
    let acceptedUntil: Date | null = null;
    if (body.expiresAt !== undefined) {
      if (act !== 'accept_risk') throw new BadRequestException('expiresAt is only allowed when accepting a risk');
      acceptedUntil = new Date(body.expiresAt);
      if (Number.isNaN(acceptedUntil.getTime()) || acceptedUntil.getTime() <= Date.now()) {
        throw new BadRequestException('expiresAt must be a date in the future');
      }
    }
    const { to, eventType } = ACTION_TARGET[act];

    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const cur = await client.query<{ status: string; project_id: string; module_id: string }>(
        `SELECT status, project_id, module_id FROM findings WHERE id = $1::uuid FOR UPDATE`,
        [id],
      );
      const row = cur.rows[0];
      if (!row) throw new NotFoundException('Finding not found');
      const from = row.status as FindingStatus;
      if (!canTransitionFinding(from, to, { hasJustification: justification !== null, hasEvidence: false })) {
        throw new ConflictException(`A finding that is "${from}" cannot be changed with "${act}"`);
      }
      try {
        await client.query(
          `INSERT INTO finding_events (org_id, finding_id, type, actor_user_id, justification, payload)
           VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5, $6::jsonb)`,
          [
            user.orgId,
            id,
            eventType,
            user.userId,
            justification,
            JSON.stringify({ from, to, ...(acceptedUntil ? { expiresAt: acceptedUntil.toISOString() } : {}) }),
          ],
        );
        await client.query(
          `UPDATE findings
              SET status = $2, accepted_until = $3::timestamptz,
                  reopen_count = reopen_count + $4::int, updated_at = now()
            WHERE id = $1::uuid`,
          [id, to, acceptedUntil, act === 'reopen' ? 1 : 0],
        );
      } catch (err) {
        if (isGuardViolation(err)) throw new ConflictException('This change is not allowed for the finding in its current state');
        throw err;
      }
      // The justification text is not copied into audit_log (it stays in finding_events).
      await client.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
         VALUES ($1::uuid, $2::uuid, $3, 'finding', $4::uuid, $5::jsonb)`,
        [
          user.orgId,
          user.userId,
          `finding.${act}`,
          id,
          JSON.stringify({ from, to, projectId: row.project_id, moduleId: row.module_id, hasJustification: justification !== null }),
        ],
      );
      const d = await this.loadDetail(client, id);
      if (!d) throw new NotFoundException('Finding not found');
      return d;
    });
  }

  /**
   * Acknowledge many findings at once. Only the acknowledge action exists here: accept_risk and
   * false_positive need a per-finding justification and are never bulk. Findings that are not
   * visible or not in a status that allows acknowledging are skipped, not failed.
   */
  async bulkAcknowledge(user: AuthUser, ids: string[]): Promise<BulkAcknowledgeResponse> {
    const unique = [...new Set(ids)];
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const cur = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM findings WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
        [unique],
      );
      const eligible = cur.rows.filter((r) =>
        canTransitionFinding(r.status as FindingStatus, 'acknowledged', { hasJustification: false, hasEvidence: false }),
      );
      if (eligible.length > 0) {
        const eligibleIds = eligible.map((r) => r.id);
        await client.query(
          `INSERT INTO finding_events (org_id, finding_id, type, actor_user_id, payload)
           SELECT $1::uuid, t.id, 'acknowledged', $2::uuid, jsonb_build_object('from', t.status, 'to', 'acknowledged', 'bulk', true)
             FROM unnest($3::uuid[], $4::text[]) AS t(id, status)`,
          [user.orgId, user.userId, eligibleIds, eligible.map((r) => r.status)],
        );
        try {
          await client.query(
            `UPDATE findings SET status = 'acknowledged', updated_at = now() WHERE id = ANY($1::uuid[])`,
            [eligibleIds],
          );
        } catch (err) {
          if (isGuardViolation(err)) throw new ConflictException('Some findings changed state; reload and try again');
          throw err;
        }
        await client.query(
          `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, metadata)
           VALUES ($1::uuid, $2::uuid, 'finding.bulk_acknowledge', 'finding', $3::jsonb)`,
          [user.orgId, user.userId, JSON.stringify({ count: eligible.length })],
        );
      }
      return { acknowledged: eligible.length, skipped: unique.length - eligible.length };
    });
  }

  /**
   * CSV of the filtered findings (limit and offset of the query are ignored; at most MAX_EXPORT_ROWS).
   * Only identifying and triage columns are exported: no evidence, no description. Cells that start
   * with = + - @ TAB or CR are neutralised in findings-csv.ts.
   */
  async exportCsv(user: AuthUser, query: FindingListQuery): Promise<string> {
    const { where, params } = buildFilter(query);
    const rows = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) =>
      client.query<FindingRow>(
        `SELECT ${LIST_COLUMNS} FROM findings f JOIN projects p ON p.id = f.project_id ${where}
          ORDER BY ${ORDER} LIMIT ${MAX_EXPORT_ROWS}`,
        params,
      ),
    );
    return toCsv(
      [
        'id', 'project', 'module', 'rule', 'title', 'severity', 'confidence', 'status', 'file', 'line',
        'package', 'installed_version', 'fixed_version', 'first_detected', 'last_detected', 'owasp_top10',
      ],
      rows.rows.map((r) => {
        const s = toSummary(r);
        return [
          s.id, s.projectName, s.moduleId, s.ruleId, s.title, s.severity, s.confidence, s.status,
          s.filePath, s.line, r.package_name, r.installed_version, r.fixed_version,
          s.firstDetectedAt, s.lastDetectedAt, s.standards.owaspTop10.join('; '),
        ];
      }),
    );
  }

  private async loadDetail(client: PoolClient, id: string): Promise<FindingDetailDto | null> {
    const f = await client.query<FindingRow>(
      `SELECT ${DETAIL_COLUMNS} FROM findings f JOIN projects p ON p.id = f.project_id WHERE f.id = $1::uuid`,
      [id],
    );
    const row = f.rows[0];
    if (!row) return null;
    const occ = await client.query<OccurrenceRow>(
      `SELECT audit_id, file_path, line, detected_at FROM finding_occurrences
        WHERE finding_id = $1::uuid ORDER BY detected_at DESC, id LIMIT ${MAX_OCCURRENCES}`,
      [id],
    );
    const ev = await client.query<EventRow>(
      `SELECT id, type, actor_user_id, justification, payload, created_at FROM finding_events
        WHERE finding_id = $1::uuid ORDER BY id DESC LIMIT ${MAX_EVENTS}`,
      [id],
    );
    return toDetail(row, occ.rows, ev.rows);
  }
}
