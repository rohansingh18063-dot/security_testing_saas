import { BadRequestException, Injectable } from '@nestjs/common';
import { OrgPolicyUpdateRequestSchema } from '@audit/shared';
import type { MemberDto, MembersResponse, OrgPolicyDto } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';

type PolicyRow = {
  mode_b_enabled: boolean;
  live_scans_enabled: boolean;
  llm_policy: OrgPolicyDto['llmPolicy'];
  monthly_ai_budget_cents: number | null;
  source_retention_days: number;
  report_retention_days: number;
};

// Fixed map from DTO key to column and SQL cast. Column names never come from the request.
const FIELDS: { key: keyof OrgPolicyDto; column: keyof PolicyRow; cast: string }[] = [
  { key: 'modeBEnabled', column: 'mode_b_enabled', cast: 'boolean' },
  { key: 'liveScansEnabled', column: 'live_scans_enabled', cast: 'boolean' },
  { key: 'llmPolicy', column: 'llm_policy', cast: 'text' },
  { key: 'monthlyAiBudgetCents', column: 'monthly_ai_budget_cents', cast: 'integer' },
  { key: 'sourceRetentionDays', column: 'source_retention_days', cast: 'integer' },
  { key: 'reportRetentionDays', column: 'report_retention_days', cast: 'integer' },
];
const SELECT_COLS = FIELDS.map((f) => f.column).join(', ');

export function toPolicyDto(r: PolicyRow): OrgPolicyDto {
  return {
    modeBEnabled: r.mode_b_enabled,
    liveScansEnabled: r.live_scans_enabled,
    llmPolicy: r.llm_policy,
    monthlyAiBudgetCents: r.monthly_ai_budget_cents,
    sourceRetentionDays: r.source_retention_days,
    reportRetentionDays: r.report_retention_days,
  };
}

/**
 * Org policy and member list.
 * NOTE: modeBEnabled and liveScansEnabled are stored as requested, but this version of the product still treats
 * Mode B and live scans as unavailable: no code path reads these flags to start either. The DTO is unchanged on purpose.
 */
@Injectable()
export class OrgPolicyService {
  constructor(private readonly db: DbService) {}

  async getPolicy(user: AuthUser): Promise<OrgPolicyDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      // Orgs created after 0007 have no row until first use; the defaults are the restrictive ones.
      await client.query('INSERT INTO org_policies (org_id) VALUES ($1::uuid) ON CONFLICT (org_id) DO NOTHING', [
        user.orgId,
      ]);
      const res = await client.query<PolicyRow>(`SELECT ${SELECT_COLS} FROM org_policies WHERE org_id = $1::uuid`, [
        user.orgId,
      ]);
      return toPolicyDto(res.rows[0]!);
    });
  }

  /** Owner-only (the controller enforces it). Partial update; writes one audit_log row listing changed fields. */
  async updatePolicy(user: AuthUser, rawBody: unknown): Promise<OrgPolicyDto> {
    const parsed = OrgPolicyUpdateRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      // Paths and zod messages only, never submitted values.
      const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
      throw new BadRequestException(`Invalid request: ${details}`);
    }
    const body = parsed.data as Partial<Record<keyof OrgPolicyDto, unknown>>;
    const changes = FIELDS.filter((f) => body[f.key] !== undefined);
    if (changes.length === 0) throw new BadRequestException('Invalid request: no policy fields to update');

    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      await client.query('INSERT INTO org_policies (org_id) VALUES ($1::uuid) ON CONFLICT (org_id) DO NOTHING', [
        user.orgId,
      ]);
      const before = (
        await client.query<PolicyRow>(`SELECT ${SELECT_COLS} FROM org_policies WHERE org_id = $1::uuid FOR UPDATE`, [
          user.orgId,
        ])
      ).rows[0]!;

      const sets = changes.map((f, i) => `${f.column} = $${i + 2}::${f.cast}`);
      const params: unknown[] = [user.orgId, ...changes.map((f) => body[f.key])];
      const after = (
        await client.query<PolicyRow>(
          `UPDATE org_policies SET ${sets.join(', ')} WHERE org_id = $1::uuid RETURNING ${SELECT_COLS}`,
          params,
        )
      ).rows[0]!;

      // Policy values are settings, not secrets: from/to are safe to record.
      const diff: Record<string, { from: unknown; to: unknown }> = {};
      for (const f of changes) diff[f.key] = { from: before[f.column], to: after[f.column] };
      await client.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, metadata)
         VALUES ($1::uuid, $2::uuid, 'policy.updated', 'org_policy', $3::jsonb)`,
        [user.orgId, user.userId, JSON.stringify({ changes: diff })],
      );
      return toPolicyDto(after);
    });
  }

  async listMembers(user: AuthUser): Promise<MembersResponse> {
    const rows = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      // SECURITY DEFINER (0005): returns rows only for the caller's own tenant context.
      const res = await client.query<{ user_id: string; email: string; role: string }>(
        'SELECT user_id, email, role FROM org_member_directory($1::uuid)',
        [user.orgId],
      );
      return res.rows;
    });
    const members = rows.map((r) => ({ userId: r.user_id, email: r.email, role: r.role }) as MemberDto);
    return { members };
  }
}
