import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { evidenceStatus, type EvidenceFact, type HypothesisFacts } from '@audit/shared';
import type { AuditFinishContext, AuditFinishHook } from '../audits/finish-hooks/audit-finish-hook';
import { AuditFinishHooksRegistry } from '../audits/finish-hooks/audit-finish-hooks.registry';
import type { AuditModuleRowLite } from '../overview/check-results.service';
import { deriveAdvisoryChecks, type AdvisoryFacts } from './advisory-checks';

/**
 * Finish hook, order 19: runs after findings promotion (10) and suppressions (15) and BEFORE the generic
 * checks + scores hook (20). It writes the check_results rows of modules 14, 17 and 18 itself. The generic hook
 * inserts with ON CONFLICT (audit_id, module_id, check_id) DO NOTHING, so these rows win; without this hook the
 * generic rule ("completed with no findings => passed") would wrongly pass an advisory module that had no evidence.
 *
 * Also mirrors each outcome into advisory_check_results, whose CHECK constraint forbids 'passed' without evidence.
 * Uses ONLY ctx.client; idempotent; logs counts and ids only.
 */
@Injectable()
export class AdvisoryChecksHook implements AuditFinishHook, OnModuleInit {
  readonly name = 'advisory-checks';
  readonly order = 19;
  private readonly logger = new Logger(AdvisoryChecksHook.name);

  constructor(private readonly registry: AuditFinishHooksRegistry) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async run(ctx: AuditFinishContext): Promise<void> {
    const { client, orgId, auditId, projectId } = ctx;

    const modules = await client.query<AuditModuleRowLite>(
      `SELECT module_id, status, reason_code, reason FROM audit_modules
        WHERE audit_id = $1::uuid AND module_id IN ('14','17','18') ORDER BY module_id`,
      [auditId],
    );
    if (modules.rows.length === 0) return;

    const today = new Date().toISOString().slice(0, 10);
    const ev = await client.query<{ item_key: string; expires: string; revoked: boolean }>(
      `SELECT item_key, to_char(expires_at, 'YYYY-MM-DD') AS expires, (revoked_at IS NOT NULL) AS revoked
         FROM advisory_evidence_items
        WHERE project_id = $1::uuid AND org_id = $2::uuid
        LIMIT 2000`,
      [projectId, orgId],
    );
    const evidence: EvidenceFact[] = ev.rows.map((r) => ({
      itemKey: r.item_key,
      source: 'user',
      status: evidenceStatus({ expiresAt: r.expires, revokedAt: r.revoked ? 'revoked' : null }, today),
    }));

    const sig = await client.query<{ module_id: string; n: number | string }>(
      // Module 17: only 'backup_config' hints count as evidence; restore hints in code prove nothing about a restore.
      `SELECT module_id, count(*)::int AS n FROM advisory_signals
        WHERE audit_id = $1::uuid AND NOT (module_id = '17' AND category <> 'backup_config')
        GROUP BY module_id`,
      [auditId],
    );
    const sigBy = new Map(sig.rows.map((r) => [r.module_id, Number(r.n)]));

    const hyp = await client.query<{ total: number | string; unreviewed: number | string; confirmed: number | string; dismissed: number | string; evidence: number | string }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE review_status = 'unreviewed')::int AS unreviewed,
              count(*) FILTER (WHERE review_status = 'confirmed')::int AS confirmed,
              count(*) FILTER (WHERE review_status = 'dismissed')::int AS dismissed,
              coalesce(sum(jsonb_array_length(evidence)), 0)::int AS evidence
         FROM advisory_hypotheses WHERE audit_id = $1::uuid`,
      [auditId],
    );
    const h = hyp.rows[0];
    const hypotheses: HypothesisFacts = {
      total: Number(h?.total ?? 0),
      unreviewed: Number(h?.unreviewed ?? 0),
      confirmed: Number(h?.confirmed ?? 0),
      dismissed: Number(h?.dismissed ?? 0),
      evidenceCount: Number(h?.evidence ?? 0),
    };

    // The worker records whether its walk hit the caps in audit_modules.result_summary.truncated (see runner).
    const trunc = await client.query<{ module_id: string; truncated: boolean | null }>(
      `SELECT module_id, ((result_summary ->> 'truncated') = 'true') AS truncated FROM audit_modules
        WHERE audit_id = $1::uuid AND module_id IN ('17','18')`,
      [auditId],
    );
    const truncBy = new Map(trunc.rows.map((r) => [r.module_id, r.truncated === true]));

    const facts: AdvisoryFacts = {
      evidence,
      signalCount: { '17': sigBy.get('17') ?? 0, '18': sigBy.get('18') ?? 0 },
      signalsTruncated: { '17': truncBy.get('17') ?? false, '18': truncBy.get('18') ?? false },
      hypotheses,
    };
    const derived = deriveAdvisoryChecks(modules.rows, facts);
    if (derived.length === 0) return;

    await client.query(
      `INSERT INTO check_results (org_id, audit_id, module_id, check_id, outcome, reason_code, reason, mandatory)
       SELECT $1::uuid, $2::uuid, t.module_id, t.check_id, t.outcome, t.reason_code, t.reason, false
         FROM unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::text[])
              AS t(module_id, check_id, outcome, reason_code, reason)
       ON CONFLICT (audit_id, module_id, check_id) DO NOTHING`,
      [
        orgId,
        auditId,
        derived.map((d) => d.moduleId),
        derived.map((d) => d.checkId),
        derived.map((d) => d.outcome),
        derived.map((d) => d.reasonCode),
        derived.map((d) => d.reason.slice(0, 500)),
      ],
    );
    await client.query(
      `INSERT INTO advisory_check_results (org_id, audit_id, module_id, check_id, outcome, reason_code, evidence_count)
       SELECT $1::uuid, $2::uuid, t.module_id, t.check_id, t.outcome, t.reason_code, t.evidence_count
         FROM unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::int[])
              AS t(module_id, check_id, outcome, reason_code, evidence_count)
       ON CONFLICT (audit_id, module_id, check_id) DO NOTHING`,
      [
        orgId,
        auditId,
        derived.map((d) => d.moduleId),
        derived.map((d) => d.checkId),
        derived.map((d) => d.outcome),
        derived.map((d) => d.reasonCode),
        derived.map((d) => d.evidenceCount),
      ],
    );
    this.logger.log(`advisory checks derived audit=${auditId} count=${derived.length}`);
  }
}
