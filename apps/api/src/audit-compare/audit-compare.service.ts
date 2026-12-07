import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { COMPARE_ITEM_CAP, type AuditCompareResponse } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { toAuditSummaryDto, type AuditSummaryRow } from '../audits/audits.mapper';
import {
  capList,
  toCompareFinding,
  toCoverageChanges,
  type CompareFindingRow,
  type CompareModuleRow,
} from './audit-compare.mapper';

const FINDING_COLS = `f.id, f.project_id, p.name AS project_name, f.module_id, f.rule_id, f.title, f.severity,
  f.confidence, f.status, f.file_path, f.line, f.first_detected_at, f.last_detected_at, f.standards`;
const SEVERITY_ORDER = `CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2
    WHEN 'low' THEN 3 ELSE 4 END`;
const ORDER = `ORDER BY ${SEVERITY_ORDER}, f.module_id, f.rule_id, f.id`;

// A finding "was verified fixed before head" when a 'verified' event (written by the findings
// promotion when a completed module no longer reports it) predates the head audit's creation.
// Events are append-only and RLS-scoped. Parameter $3 is head.created_at.
const VERIFIED_BEFORE_HEAD = `EXISTS (SELECT 1 FROM finding_events e
    WHERE e.finding_id = f.id AND e.type = 'verified' AND e.created_at < $3::timestamptz)`;

interface AuditRowWithCreated extends AuditSummaryRow {
  created_at: Date;
}

@Injectable()
export class AuditCompareService {
  constructor(private readonly db: DbService) {}

  async compare(user: AuthUser, baseId: string, headId: string): Promise<AuditCompareResponse> {
    if (baseId.toLowerCase() === headId.toLowerCase()) {
      throw new BadRequestException('base and head must be different audits');
    }
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      // RLS hides other orgs' audits, so a foreign id is indistinguishable from a missing one (404).
      const audits = await client.query<AuditRowWithCreated>(
        `SELECT a.id, a.project_id, p.name AS project_name, a.profile, a.status, a.created_at, a.finished_at,
                (SELECT jsonb_object_agg(s.status, s.n) FROM
                   (SELECT m.status, count(*)::int AS n FROM audit_modules m WHERE m.audit_id = a.id GROUP BY m.status) s) AS counts
           FROM audits a JOIN projects p ON p.id = a.project_id
          WHERE a.id = ANY($1::uuid[])`,
        [[baseId, headId]],
      );
      const base = audits.rows.find((r) => r.id === baseId);
      const head = audits.rows.find((r) => r.id === headId);
      if (!base || !head) throw new NotFoundException('Audit not found');
      if (base.project_id !== head.project_id) {
        throw new BadRequestException('Both audits must belong to the same project');
      }

      const limit = COMPARE_ITEM_CAP + 1; // one extra row tells us the list was cut

      // New: in head, not in base, never verified fixed before head started.
      const created = await client.query<CompareFindingRow>(
        `/* compare:new */ SELECT ${FINDING_COLS}
           FROM finding_occurrences h
           JOIN findings f ON f.id = h.finding_id
           JOIN projects p ON p.id = f.project_id
          WHERE h.audit_id = $2
            AND NOT EXISTS (SELECT 1 FROM finding_occurrences b WHERE b.finding_id = f.id AND b.audit_id = $1)
            AND NOT ${VERIFIED_BEFORE_HEAD}
          ${ORDER} LIMIT ${limit}`,
        [baseId, headId, head.created_at],
      );

      // Regressed: like new, but the finding had been verified fixed before head started.
      const regressedRes = await client.query<CompareFindingRow>(
        `/* compare:regressed */ SELECT ${FINDING_COLS}
           FROM finding_occurrences h
           JOIN findings f ON f.id = h.finding_id
           JOIN projects p ON p.id = f.project_id
          WHERE h.audit_id = $2
            AND NOT EXISTS (SELECT 1 FROM finding_occurrences b WHERE b.finding_id = f.id AND b.audit_id = $1)
            AND ${VERIFIED_BEFORE_HEAD}
          ${ORDER} LIMIT ${limit}`,
        [baseId, headId, head.created_at],
      );

      // Resolved: in base, not in head, AND the finding's module completed in head. A module that
      // was not assessed / errored / not applicable in head says nothing about the finding.
      const resolvedRes = await client.query<CompareFindingRow>(
        `/* compare:resolved */ SELECT ${FINDING_COLS}
           FROM finding_occurrences b
           JOIN findings f ON f.id = b.finding_id
           JOIN projects p ON p.id = f.project_id
          WHERE b.audit_id = $1
            AND NOT EXISTS (SELECT 1 FROM finding_occurrences h WHERE h.finding_id = f.id AND h.audit_id = $2)
            AND EXISTS (SELECT 1 FROM audit_modules m
                         WHERE m.audit_id = $2 AND m.module_id = f.module_id AND m.status = 'completed')
          ${ORDER} LIMIT ${limit}`,
        [baseId, headId],
      );

      const unchanged = await client.query<{ n: number | string }>(
        `/* compare:unchanged */ SELECT count(*)::int AS n
           FROM finding_occurrences b
          WHERE b.audit_id = $1
            AND EXISTS (SELECT 1 FROM finding_occurrences h WHERE h.finding_id = b.finding_id AND h.audit_id = $2)`,
        [baseId, headId],
      );

      const modules = await client.query<CompareModuleRow>(
        `/* compare:modules */ SELECT audit_id, module_id, status FROM audit_modules WHERE audit_id = ANY($1::uuid[])`,
        [[baseId, headId]],
      );

      const n = capList(created.rows);
      const r = capList(resolvedRes.rows);
      const g = capList(regressedRes.rows);
      return {
        base: toAuditSummaryDto(base),
        head: toAuditSummaryDto(head),
        new: n.items.map(toCompareFinding),
        resolved: r.items.map(toCompareFinding),
        regressed: g.items.map(toCompareFinding),
        unchangedCount: Number(unchanged.rows[0]?.n ?? 0),
        coverageChanges: toCoverageChanges(
          modules.rows.filter((m) => m.audit_id === baseId),
          modules.rows.filter((m) => m.audit_id === headId),
        ),
        truncated: n.truncated || r.truncated || g.truncated,
      };
    });
  }
}
