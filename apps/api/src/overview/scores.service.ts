import { Injectable } from '@nestjs/common';
import {
  computeScores,
  computeSeverity,
  type Confidence,
  type CheckOutcome,
  type ScoreSummary,
  type Severity,
} from '@audit/shared';
import type { AuditFinishContext } from '../audits/finish-hooks/audit-finish-hook';

interface CheckRow {
  module_id: string;
  check_id: string;
  outcome: string;
  mandatory: boolean;
}

interface FindingRow {
  module_id: string;
  severity: string;
  confidence: string;
  // pg returns numeric as string
  cvss_score: string | number | null;
}

type ScoreInput = Parameters<typeof computeScores>[0];

/** Groups stored rows into computeScores input. Severity goes through the shared severity engine. */
export function buildScoreInput(checks: CheckRow[], findings: FindingRow[]): ScoreInput {
  const modules = new Map<string, ScoreInput['modules'][number]>();
  const get = (id: string) => {
    let m = modules.get(id);
    if (!m) {
      m = { moduleId: id, checks: [], findings: [] };
      modules.set(id, m);
    }
    return m;
  };
  for (const c of checks) {
    get(c.module_id).checks.push({ checkId: c.check_id, outcome: c.outcome as CheckOutcome, mandatory: c.mandatory });
  }
  for (const f of findings) {
    // Only modules that have checks take part in the score; a finding of a module with no check
    // rows would otherwise create a module with zero planned checks.
    if (!modules.has(f.module_id)) continue;
    const confidence = f.confidence as Confidence;
    const { severity } = computeSeverity({
      moduleId: f.module_id,
      scannerSeverity: f.severity as Severity,
      confidence,
      cvssScore: f.cvss_score === null || f.cvss_score === undefined ? null : Number(f.cvss_score),
      epss: null,
      kev: null,
      reachability: null,
    });
    get(f.module_id).findings.push({ severity, confidence });
  }
  return { modules: [...modules.values()].sort((a, b) => a.moduleId.localeCompare(b.moduleId)) };
}

@Injectable()
export class ScoresService {
  /**
   * Reads the stored check_results and audit_findings of the audit, computes the score summary
   * and stores it in score_summaries. Reads check_results back from the database (instead of using
   * values in memory) so a retried finish stores a summary that matches the stored checks.
   * Idempotent: score_summaries is append-only with audit_id as primary key (DO NOTHING).
   * Returns null when the audit has no check_results (nothing honest to score).
   */
  async computeAndStore(ctx: AuditFinishContext): Promise<ScoreSummary | null> {
    const client = ctx.client;
    const checks = await client.query<CheckRow>(
      `SELECT module_id, check_id, outcome, mandatory FROM check_results
        WHERE audit_id = $1 ORDER BY module_id, check_id`,
      [ctx.auditId],
    );
    if (checks.rows.length === 0) return null;

    const findings = await client.query<FindingRow>(
      `SELECT module_id, severity, confidence, cvss_score FROM audit_findings WHERE audit_id = $1`,
      [ctx.auditId],
    );

    const summary = computeScores(buildScoreInput(checks.rows, findings.rows));
    await client.query(
      `INSERT INTO score_summaries (audit_id, org_id, formula_version, summary, partial, readiness)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)
       ON CONFLICT (audit_id) DO NOTHING`,
      [ctx.auditId, ctx.orgId, summary.formulaVersion, JSON.stringify(summary), summary.overall.partial, summary.readiness],
    );
    return summary;
  }
}
