import { BadRequestException } from '@nestjs/common';
import type { AuthUser } from '../auth';
import { OrgPolicyService } from './org-policy.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

const baseRow = {
  mode_b_enabled: false,
  live_scans_enabled: false,
  llm_policy: 'zdr_only',
  monthly_ai_budget_cents: null,
  source_retention_days: 30,
  report_retention_days: 90,
};

function setup() {
  const query = jest.fn(async (sql: string, params?: unknown[]) => {
    if (sql.startsWith('UPDATE org_policies')) {
      // Echo the new retention value so the test can see what was applied.
      return { rows: [{ ...baseRow, source_retention_days: params?.[1] ?? 30 }] };
    }
    if (sql.includes('FROM org_policies')) return { rows: [baseRow] };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { svc: new OrgPolicyService({ withTenant } as never), query, withTenant };
}

describe('OrgPolicyService', () => {
  it('reads the policy inside a tenant transaction and maps columns to the DTO', async () => {
    const m = setup();
    const p = await m.svc.getPolicy(user);
    expect(m.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: USER }, expect.any(Function));
    expect(p).toEqual({
      modeBEnabled: false,
      liveScansEnabled: false,
      llmPolicy: 'zdr_only',
      monthlyAiBudgetCents: null,
      sourceRetentionDays: 30,
      reportRetentionDays: 90,
    });
  });

  it('updates only the fields sent, with bound parameters, and writes a policy.updated audit row', async () => {
    const m = setup();
    const p = await m.svc.updatePolicy(user, { sourceRetentionDays: 7 });
    expect(p.sourceRetentionDays).toBe(7);
    const upd = m.query.mock.calls.find((c) => (c[0] as string).startsWith('UPDATE org_policies'))!;
    expect(upd[0]).toContain('source_retention_days = $2::integer');
    expect(upd[0].split(' WHERE ')[0]).not.toContain('llm_policy');
    expect(upd[1]).toEqual([ORG, 7]);
    const log = m.query.mock.calls.find((c) => (c[0] as string).includes('INSERT INTO audit_log'))!;
    expect(log[0]).toContain("'policy.updated'");
  });

  it('rejects an empty update and an invalid value with 400, writing nothing', async () => {
    const m = setup();
    await expect(m.svc.updatePolicy(user, {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(m.svc.updatePolicy(user, { llmPolicy: 'anything_goes' })).rejects.toBeInstanceOf(BadRequestException);
    expect(m.withTenant).not.toHaveBeenCalled();
  });
});
