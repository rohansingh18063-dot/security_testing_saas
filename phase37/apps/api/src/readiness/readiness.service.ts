import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  BUILTIN_POLICY,
  VERDICT_LABELS,
  VERDICT_STATEMENTS,
  mergePolicies,
  weakeningRules,
  type OrgPolicyCreateRequest,
  type PolicyRule,
  type ReadinessDto,
  type ReadinessItem,
  type ReadinessPolicyDto,
  type ReadinessVerdict,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';

interface VerdictRow {
  audit_id: string;
  project_id: string;
  policy_version: string;
  verdict: ReadinessVerdict;
  mandatory_blockers: ReadinessItem[];
  recommended_gaps: ReadinessItem[];
  unassessed_scope: ReadinessItem[];
  assessed_check_count: number;
  computed_at: Date | string;
}

interface PolicyRow {
  version: number;
  rules: PolicyRule[];
  note: string | null;
  created_at: Date | string;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

/** Reads stored verdicts and manages org policy versions. The verdict itself is only ever written by ReadinessHook. */
@Injectable()
export class ReadinessService {
  constructor(private readonly db: DbService) {}

  async getVerdict(user: AuthUser, auditId: string): Promise<ReadinessDto> {
    const res = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (client) =>
      client.query<VerdictRow>(
        `SELECT audit_id, project_id, policy_version, verdict, mandatory_blockers, recommended_gaps, unassessed_scope,
                assessed_check_count, computed_at
           FROM readiness_verdicts WHERE audit_id = $1::uuid`,
        [auditId],
      ),
    );
    const r = res.rows[0];
    // Honest empty state: no row means module 21 was not part of that audit (or the audit has not finished).
    if (!r) throw new NotFoundException('No readiness verdict for this audit. Module 21 was not selected, or the audit has not finished.');
    return {
      auditId: r.audit_id,
      projectId: r.project_id,
      computedAt: iso(r.computed_at),
      result: {
        verdict: r.verdict,
        // Wording comes from code by verdict, never from a stored string.
        label: VERDICT_LABELS[r.verdict],
        statement: VERDICT_STATEMENTS[r.verdict],
        policyVersion: r.policy_version,
        mandatoryBlockers: r.mandatory_blockers,
        recommendedGaps: r.recommended_gaps,
        unassessedScope: r.unassessed_scope,
        assessedCheckCount: r.assessed_check_count,
      },
    };
  }

  async getPolicy(user: AuthUser): Promise<ReadinessPolicyDto> {
    const row = await this.latestOrgPolicy(user);
    const org = row ? { source: 'org' as const, version: row.version, rules: row.rules, createdAt: iso(row.created_at), note: row.note } : null;
    return { builtin: BUILTIN_POLICY, org, effectiveVersion: mergePolicies(BUILTIN_POLICY, org).version };
  }

  /**
   * Creates the next org policy version. Rejected (400) when a rule would LOWER a built-in mandatory check: an org may
   * make the policy stricter, never weaker. Rules are not deduplicated here (merge is strictest-wins).
   */
  async createPolicy(user: AuthUser, body: OrgPolicyCreateRequest): Promise<ReadinessPolicyDto> {
    const weakening = weakeningRules(BUILTIN_POLICY, body.rules);
    if (weakening.length > 0) {
      throw new BadRequestException(
        `A policy can add requirements but cannot relax built-in required checks (${weakening.map((w) => `${w.moduleId}/${w.checkId}`).join(', ')}).`,
      );
    }
    if (body.rules.some((r) => r.moduleId === '21')) throw new BadRequestException('Module 21 cannot be a policy rule: it evaluates the others.');
    try {
      await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
        await client.query(
          `INSERT INTO readiness_policies (org_id, version, rules, note, created_by)
           SELECT $1::uuid, coalesce(max(version), 0) + 1, $2::jsonb, $3, $4::uuid
             FROM readiness_policies WHERE org_id = $1::uuid`,
          [user.orgId, JSON.stringify(body.rules), body.note ?? null, user.userId],
        );
        await client.query(
          `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
           VALUES ($1::uuid, $2::uuid, 'readiness.policy.create', 'organization', $1::uuid, $3::jsonb)`,
          [user.orgId, user.userId, JSON.stringify({ rules: body.rules.length })],
        );
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new ConflictException('The policy was changed at the same time. Reload and try again.');
      throw e;
    }
    return this.getPolicy(user);
  }

  private async latestOrgPolicy(user: AuthUser): Promise<PolicyRow | undefined> {
    const res = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (client) =>
      client.query<PolicyRow>(`SELECT version, rules, note, created_at FROM readiness_policies ORDER BY version DESC LIMIT 1`),
    );
    return res.rows[0];
  }
}
