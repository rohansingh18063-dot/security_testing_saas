import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { toSarif, type SarifLog } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';

/** Hard cap so one export cannot exhaust memory; one extra row is read to detect truncation. */
export const MAX_SARIF_FINDINGS = 20000;

interface Row {
  module_id: string;
  rule_id: string;
  title: string;
  description: string | null;
  severity: string;
  file_path: string | null;
  line: number | null;
}

@Injectable()
export class SarifService {
  private readonly logger = new Logger(SarifService.name);

  constructor(private readonly db: DbService) {}

  /**
   * SARIF for one audit. Tenant data only through withTenant; an audit of another org is hidden by
   * RLS and answers 404. Only the columns below are selected: evidence_masked is deliberately NOT
   * read, so no evidence of any kind can reach the export. All values are bound parameters.
   */
  async build(user: AuthUser, auditId: string): Promise<SarifLog> {
    const data = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const a = await client.query<{ id: string; name: string }>(
        `SELECT a.id, p.name
           FROM audits a JOIN projects p ON p.id = a.project_id
          WHERE a.id = $1`,
        [auditId],
      );
      const audit = a.rows[0];
      if (!audit) return null;
      const f = await client.query<Row>(
        `SELECT f.module_id, f.rule_id, f.title, f.description, f.severity, f.file_path, f.line
           FROM audit_findings f
          WHERE f.audit_id = $1
          ORDER BY f.module_id, f.rule_id, f.file_path NULLS LAST, f.line NULLS LAST
          LIMIT ${MAX_SARIF_FINDINGS + 1}`,
        [auditId],
      );
      return { audit, rows: f.rows };
    });
    if (data === null) throw new NotFoundException('Audit not found');

    const truncated = data.rows.length > MAX_SARIF_FINDINGS;
    const rows = truncated ? data.rows.slice(0, MAX_SARIF_FINDINGS) : data.rows;
    if (truncated) this.logger.warn(`sarif export for audit ${auditId} truncated at ${MAX_SARIF_FINDINGS}`);

    return toSarif({
      audit: { id: data.audit.id, projectName: data.audit.name },
      findings: rows.map((r) => ({
        ruleId: r.rule_id,
        title: r.title,
        description: r.description,
        severity: r.severity,
        filePath: r.file_path,
        line: r.line,
        moduleId: r.module_id,
      })),
      truncated,
    });
  }
}
