import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  BUILTIN_POLICY,
  MODULE_CHECKS,
  evaluateReadiness,
  type CheckOutcome,
  type PolicyRule,
  type ReadinessCheckFact,
  type ReadinessPolicy,
} from '@audit/shared';
import type { AuditFinishContext, AuditFinishHook } from '../audits/finish-hooks/audit-finish-hook';
import { AuditFinishHooksRegistry } from '../audits/finish-hooks/audit-finish-hooks.registry';

/**
 * Finish hook, order 25: AFTER checks + scores (20) so every module's check_results exist, and after the advisory
 * hook (19). Computes the module 21 verdict with the pure evaluateReadiness() and stores it once per audit.
 *
 * Only runs when module 21 is part of the audit's plan. Rules:
 * - Reads check_results of every module except 21 (the engine never evaluates itself);
 * - joins advisory_check_results.evidence_count so the engine can apply its "advisory pass needs evidence" guard;
 * - policy = built-in v1 + the org's latest policy version (additions only, enforced when created and again by merge);
 * - idempotent (ON CONFLICT DO NOTHING on the audit's primary key); a retried finish never rewrites a verdict.
 * Uses ONLY ctx.client; logs ids and counts only.
 */
@Injectable()
export class ReadinessHook implements AuditFinishHook, OnModuleInit {
  readonly name = 'readiness-verdict';
  readonly order = 25;
  private readonly logger = new Logger(ReadinessHook.name);

  constructor(private readonly registry: AuditFinishHooksRegistry) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async run(ctx: AuditFinishContext): Promise<void> {
    const { client, orgId, auditId, projectId } = ctx;

    const selected = await client.query(`SELECT 1 FROM audit_modules WHERE audit_id = $1::uuid AND module_id = '21'`, [auditId]);
    if (selected.rowCount === 0) return;

    const rows = await client.query<{
      module_id: string;
      check_id: string;
      outcome: CheckOutcome;
      reason_code: string | null;
      mandatory: boolean;
      evidence_count: number | string | null;
    }>(
      `SELECT c.module_id, c.check_id, c.outcome, c.reason_code, c.mandatory, a.evidence_count
         FROM check_results c
         LEFT JOIN advisory_check_results a
                ON a.audit_id = c.audit_id AND a.module_id = c.module_id AND a.check_id = c.check_id
        WHERE c.audit_id = $1::uuid AND c.module_id <> '21'`,
      [auditId],
    );
    const facts: ReadinessCheckFact[] = rows.rows.map((r) => ({
      moduleId: r.module_id,
      checkId: r.check_id,
      name: MODULE_CHECKS[r.module_id]?.find((k) => k.checkId === r.check_id)?.name ?? r.check_id,
      outcome: r.outcome,
      mandatory: r.mandatory,
      // Advisory modules: a missing mirror row means no evidence was recorded, i.e. 0.
      evidenceCount: r.evidence_count === null ? 0 : Number(r.evidence_count),
      reasonCode: r.reason_code,
    }));

    const orgRow = await client.query<{ version: number; rules: PolicyRule[] }>(
      `SELECT version, rules FROM readiness_policies WHERE org_id = $1::uuid ORDER BY version DESC LIMIT 1`,
      [orgId],
    );
    const org: ReadinessPolicy | null = orgRow.rows[0]
      ? { source: 'org', version: orgRow.rows[0].version, rules: orgRow.rows[0].rules }
      : null;

    const result = evaluateReadiness(BUILTIN_POLICY, org, facts);

    await client.query(
      `INSERT INTO readiness_verdicts
         (org_id, audit_id, project_id, policy_version, verdict, mandatory_blockers, recommended_gaps, unassessed_scope, assessed_check_count)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9::int)
       ON CONFLICT (audit_id) DO NOTHING`,
      [
        orgId,
        auditId,
        projectId,
        result.policyVersion,
        result.verdict,
        JSON.stringify(result.mandatoryBlockers),
        JSON.stringify(result.recommendedGaps),
        JSON.stringify(result.unassessedScope),
        result.assessedCheckCount,
      ],
    );
    this.logger.log(
      `readiness verdict audit=${auditId} verdict=${result.verdict} blockers=${result.mandatoryBlockers.length} policy=${result.policyVersion}`,
    );
  }
}
