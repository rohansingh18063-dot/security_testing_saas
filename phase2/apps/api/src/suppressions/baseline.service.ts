import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ACTIVE_FINDING_STATUSES,
  MAX_BASELINE_FINDINGS,
  TERMINAL_AUDIT_STATUSES,
  type BaselineItemDto,
  type BaselinePreviewResponse,
  type BaselineRequest,
  type BaselineResponse,
} from '@audit/shared';
import type { PoolClient } from 'pg';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
// LIVE-REPO DEPENDENCIES (read at staging time; see integration notes): the findings lifecycle service and its
// severity ordering. The baseline never writes finding rows itself: every acceptance goes through
// FindingsService.act(), so the state machine, the justification rule, the finding_events trail and the
// per-finding audit_log row ('finding.accept_risk') are exactly those of a manual accept.
import { FindingsService } from '../findings/findings.service';
import { SEVERITY_ORDER_SQL } from '../findings/findings.mapper';

interface ItemRow {
  id: string;
  rule_id: string;
  title: string;
  severity: string;
  file_path: string | null;
  line: number | null;
  status: string;
}

const toItem = (r: ItemRow): BaselineItemDto => ({
  findingId: r.id,
  ruleId: r.rule_id,
  title: r.title,
  severity: r.severity,
  filePath: r.file_path,
  line: r.line,
  status: r.status,
});

/**
 * Baseline: accept the risk of every still-active finding seen in one audit, with ONE justification that the
 * user has seen applied to a visible list (GET findings-baseline). Limited bulk by design: more than
 * MAX_BASELINE_FINDINGS findings is refused rather than cut, so nothing unseen is ever accepted.
 */
@Injectable()
export class BaselineService {
  constructor(
    private readonly db: DbService,
    private readonly findings: FindingsService,
  ) {}

  async preview(user: AuthUser, auditId: string): Promise<BaselinePreviewResponse> {
    const { total, rows } = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (client) =>
      this.load(client, auditId, MAX_BASELINE_FINDINGS),
    );
    return {
      auditId,
      total,
      items: rows.slice(0, MAX_BASELINE_FINDINGS).map(toItem),
      cap: MAX_BASELINE_FINDINGS,
      exceedsCap: total > MAX_BASELINE_FINDINGS,
    };
  }

  async apply(user: AuthUser, body: BaselineRequest): Promise<BaselineResponse> {
    // 1. Read the list (RLS-scoped). Refuse if it is not the list the user saw.
    const { total, rows } = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (client) =>
      this.load(client, body.auditId, MAX_BASELINE_FINDINGS),
    );
    if (total > MAX_BASELINE_FINDINGS) {
      throw new BadRequestException(
        `This audit has ${total} active findings; a baseline accepts at most ${MAX_BASELINE_FINDINGS} at once. Triage the rest first.`,
      );
    }
    if (body.expectedCount !== undefined && body.expectedCount !== total) {
      throw new ConflictException('The list of findings changed since you opened it. Reload and review it again.');
    }

    // 2. One lifecycle action per finding (each is its own short transaction inside FindingsService.act). A finding
    //    that changed state meanwhile is skipped, never forced. A hard failure (database down) propagates; the
    //    findings already accepted stay accepted and a retry only sees the remainder.
    const justification = `Baseline: ${body.reason}`;
    let applied = 0;
    let skipped = 0;
    for (const r of rows) {
      try {
        await this.findings.act(user, r.id, 'accept_risk', { justification });
        applied++;
      } catch (err) {
        if (err instanceof ConflictException || err instanceof NotFoundException) skipped++;
        else throw err;
      }
    }

    // 3. One summary row for the whole action (the per-item rows were written by act()). Reason text is not copied.
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (client) =>
      client.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
         VALUES ($1::uuid, $2::uuid, 'findings.baseline', 'audit', $3::uuid, $4::jsonb)`,
        [user.orgId, user.userId, body.auditId, JSON.stringify({ applied, skipped, listed: rows.length })],
      ),
    );
    return { auditId: body.auditId, applied, skipped };
  }

  /** Active findings seen in the audit (RLS hides other tenants' audits, which then look missing). */
  private async load(client: PoolClient, auditId: string, cap: number): Promise<{ total: number; rows: ItemRow[] }> {
    const a = await client.query<{ status: string }>('SELECT status FROM audits WHERE id = $1::uuid', [auditId]);
    const audit = a.rows[0];
    if (!audit) throw new NotFoundException('Audit not found');
    // Promotion into findings happens when the audit finishes; before that there is nothing to baseline.
    if (!(TERMINAL_AUDIT_STATUSES as readonly string[]).includes(audit.status)) {
      throw new ConflictException('This audit has not finished yet');
    }
    const count = await client.query<{ n: number }>(
      `SELECT count(DISTINCT f.id)::int AS n
         FROM finding_occurrences o JOIN findings f ON f.id = o.finding_id
        WHERE o.audit_id = $1::uuid AND f.status = ANY($2::text[])`,
      [auditId, [...ACTIVE_FINDING_STATUSES]],
    );
    const list = await client.query<ItemRow>(
      `SELECT * FROM (
         SELECT DISTINCT ON (f.id) f.id, f.rule_id, f.title, f.severity, o.file_path, o.line, f.status,
                ${SEVERITY_ORDER_SQL} AS sev_order
           FROM finding_occurrences o JOIN findings f ON f.id = o.finding_id
          WHERE o.audit_id = $1::uuid AND f.status = ANY($2::text[])
          ORDER BY f.id, o.file_path NULLS FIRST, o.line NULLS FIRST
       ) d
        ORDER BY d.sev_order, d.rule_id, d.file_path NULLS FIRST, d.id
        LIMIT $3::int`,
      [auditId, [...ACTIVE_FINDING_STATUSES], cap + 1],
    );
    return { total: count.rows[0]?.n ?? 0, rows: list.rows };
  }
}
