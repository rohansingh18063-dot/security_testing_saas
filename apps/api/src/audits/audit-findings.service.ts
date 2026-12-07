import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { FindingsListResponse } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import {
  FINDING_COLUMNS,
  FINDING_ORDER,
  toFindingDtos,
  type FindingRow,
} from '../security/security.mapper';

const MAX_FINDINGS = 5000;

@Injectable()
export class AuditFindingsService {
  private readonly logger = new Logger(AuditFindingsService.name);

  constructor(private readonly db: DbService) {}

  /** GET /v1/audits/:id/findings?moduleId= . Another org's audit is hidden by RLS: 404. */
  async list(user: AuthUser, auditId: string, moduleId?: string): Promise<FindingsListResponse> {
    const rows = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const a = await client.query<{ id: string }>(`SELECT a.id FROM audits a WHERE a.id = $1`, [auditId]);
      if (a.rows.length === 0) return null;
      const f = await client.query<FindingRow>(
        `SELECT ${FINDING_COLUMNS}
           FROM audit_findings f
          WHERE f.audit_id = $1 AND ($2::text IS NULL OR f.module_id = $2::text)
          ORDER BY ${FINDING_ORDER}
          LIMIT ${MAX_FINDINGS}`,
        [auditId, moduleId ?? null],
      );
      return f.rows;
    });
    if (rows === null) throw new NotFoundException('Audit not found');

    const mapped = toFindingDtos(rows);
    if (mapped.violations > 0) {
      this.logger.warn(`findings response for audit ${auditId}: ${mapped.violations} unmasked value(s) replaced`);
    }
    return { findings: mapped.findings };
  }
}
