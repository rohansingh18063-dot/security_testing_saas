import { BadRequestException } from '@nestjs/common';
import { STANDARD_TERMS_VERSION } from '@audit/shared';
import type { AuthUser } from '../auth';
import { AiSettingsService, effectiveBudgets } from './ai-settings.service';
import { AiDisabledException, LlmGatewayError } from './llm.errors';
import { ORG_A, ORG_B, USER_1, testConfig } from './testing/fixtures';

const owner = (orgId = ORG_A): AuthUser => ({ userId: USER_1, orgId, role: 'owner', sessionId: 's1' });

function setup(opts: { acceptance?: { terms_version: string } | null; row?: Record<string, unknown>; config?: ReturnType<typeof testConfig> } = {}) {
  const row: Record<string, unknown> = {
    ai_enabled: false,
    policy_tier: 'zdr_only',
    per_audit_tokens: '200000',
    monthly_tokens: '5000000',
    per_audit_cost_micros: '5000000',
    monthly_cost_micros: '100000000',
    debug_retention_enabled: false,
    debug_retention_expires_at: null,
    byok_key_ref: null,
    ...opts.row,
  };
  const log: { sql: string; params?: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params?: unknown[]) => {
    log.push({ sql, params });
    if (sql.startsWith('INSERT INTO org_ai_settings')) return { rows: [] };
    if (sql.includes('FROM org_ai_settings')) return { rows: [row] };
    if (sql.includes('FROM llm_policy_acceptances')) {
      return { rows: opts.acceptance ? [{ accepted_by: USER_1, accepted_at: new Date('2026-12-01T00:00:00Z'), ...opts.acceptance }] : [] };
    }
    if (sql.startsWith('UPDATE org_ai_settings')) {
      const p = params!;
      return {
        rows: [
          {
            ai_enabled: p[1],
            policy_tier: p[2],
            per_audit_tokens: String(p[3]),
            monthly_tokens: String(p[4]),
            per_audit_cost_micros: String(p[5]),
            monthly_cost_micros: String(p[6]),
            debug_retention_enabled: p[7],
            debug_retention_expires_at: p[8] ? new Date(p[8] as string) : null,
            byok_key_ref: p[9],
          },
        ],
      };
    }
    return { rows: [] };
  });
  const db = { withTenant: jest.fn(async (_ctx: unknown, fn: (c: unknown) => unknown) => fn({ query })) };
  const svc = new AiSettingsService(db as never, opts.config ?? testConfig());
  return { svc, log, query };
}

const has = (log: { sql: string }[], prefix: string) => log.some((l) => l.sql.trim().startsWith(prefix));

describe('AiSettingsService', () => {
  const saved = process.env.FEATURE_AI_ENABLED;
  beforeEach(() => {
    process.env.FEATURE_AI_ENABLED = 'true';
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.FEATURE_AI_ENABLED;
    else process.env.FEATURE_AI_ENABLED = saved;
  });

  it('answers ai_disabled when the flag is off', async () => {
    process.env.FEATURE_AI_ENABLED = 'false';
    await expect(setup().svc.getSettings(owner())).rejects.toBeInstanceOf(AiDisabledException);
  });

  it('GET returns the restrictive defaults: AI off for the org, zdr_only, no acceptance', async () => {
    const dto = await setup().svc.getSettings(owner());
    expect(dto).toMatchObject({ featureEnabled: true, aiEnabled: false, policyTier: 'zdr_only', standardAcceptance: null, byokKeyRef: null });
    expect(dto.debugRetention).toEqual({ enabled: false, expiresAt: null });
    expect(dto.availableTiers).toContain('zdr_only');
    expect(dto.subProcessors.length).toBeGreaterThan(0);
  });

  it('stored budgets can never exceed the operator ceiling', () => {
    const cfg = testConfig({ budgetCeilings: { perAuditTokens: 1_000, monthlyTokens: 2_000, perAuditCostMicros: 3, monthlyCostMicros: 4 } });
    expect(effectiveBudgets({ perAuditTokens: 200_000, monthlyTokens: 5_000_000, perAuditCostMicros: 5_000_000, monthlyCostMicros: 100_000_000 }, cfg)).toEqual({
      perAuditTokens: 1_000,
      monthlyTokens: 2_000,
      perAuditCostMicros: 3,
      monthlyCostMicros: 4,
    });
  });

  describe('PUT', () => {
    it('turns the org opt-in on and writes an audit_log row without secrets', async () => {
      const { svc, log } = setup();
      const dto = await svc.updateSettings(owner(), { aiEnabled: true });
      expect(dto.aiEnabled).toBe(true);
      const audit = log.find((l) => l.sql.includes("'ai_settings.updated'"))!;
      expect(JSON.parse(audit.params![2] as string)).toEqual({
        changedFields: ['aiEnabled'],
        aiEnabled: { from: false, to: true },
        policyTier: { from: 'zdr_only', to: 'zdr_only' },
      });
    });

    it('refuses standard without acceptance and changes nothing', async () => {
      const { svc, log } = setup();
      await expect(svc.updateSettings(owner(), { policyTier: 'standard' })).rejects.toMatchObject({ code: 'standard_not_accepted' });
      expect(has(log, 'UPDATE')).toBe(false);
    });

    it('records WHO accepted WHEN (append-only row) and then allows standard', async () => {
      const { svc, log } = setup();
      const dto = await svc.updateSettings(owner(), { policyTier: 'standard', acceptStandardTerms: { termsVersion: STANDARD_TERMS_VERSION, confirm: true } });
      expect(dto.policyTier).toBe('standard');
      expect(dto.standardAcceptance).toMatchObject({ acceptedByUserId: USER_1, termsVersion: STANDARD_TERMS_VERSION, current: true });
      const ins = log.find((l) => l.sql.includes('INSERT INTO llm_policy_acceptances'))!;
      expect(ins.params!.slice(0, 3)).toEqual([ORG_A, USER_1, STANDARD_TERMS_VERSION]);
      expect(log.some((l) => l.sql.includes("'ai_settings.standard_terms_accepted'"))).toBe(true);
    });

    it('rejects acceptance of the wrong terms version', async () => {
      const { svc } = setup();
      await expect(svc.updateSettings(owner(), { policyTier: 'standard', acceptStandardTerms: { termsVersion: 'old', confirm: true } })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('an acceptance for an OLD version does not unlock standard', async () => {
      const { svc } = setup({ acceptance: { terms_version: 'old-version' } });
      await expect(svc.updateSettings(owner(), { policyTier: 'standard' })).rejects.toMatchObject({ code: 'standard_not_accepted' });
    });

    it('refuses a tier the operator has not made available to this org', async () => {
      const { svc } = setup();
      await expect(svc.updateSettings(owner(ORG_B), { policyTier: 'self_hosted' })).rejects.toBeInstanceOf(LlmGatewayError);
      // The earlier inline mock returned no settings row, so the service hit a TypeError before the policy check; use the shared mock.
      const cfgOff = setup({ config: testConfig({ allowedTiers: ['zdr_only', 'standard'] }) }).svc;
      await expect(cfgOff.updateSettings(owner(), { policyTier: 'byok', byokKeyRef: 'ref:acme/key' })).rejects.toMatchObject({ code: 'policy_blocked' });
    });

    it('byok needs a key REFERENCE; a raw key is rejected unread and never echoed', async () => {
      const { svc } = setup();
      await expect(svc.updateSettings(owner(), { policyTier: 'byok' })).rejects.toBeInstanceOf(BadRequestException);
      let message = '';
      try {
        await svc.updateSettings(owner(), { byokKeyRef: 'sk-ant-api03-FAKEFAKEFAKEFAKEFAKE0000' });
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toMatch(/byokKeyRef/);
      expect(message).not.toContain('FAKEFAKE');
    });

    it('accepts a reference and keeps its value out of audit_log', async () => {
      const { svc, log } = setup();
      const dto = await svc.updateSettings(owner(), { policyTier: 'byok', byokKeyRef: 'ref:acme/anthropic-key' });
      expect(dto.byokKeyRef).toBe('ref:acme/anthropic-key');
      for (const l of log.filter((x) => x.sql.includes('INSERT INTO audit_log'))) expect(JSON.stringify(l.params)).not.toContain('ref:acme');
    });

    it('rejects unknown fields (e.g. someone posting apiKey) and empty bodies', async () => {
      const { svc } = setup();
      await expect(svc.updateSettings(owner(), { apiKey: 'x' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.updateSettings(owner(), {})).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects budgets above the ceiling', async () => {
      const { svc } = setup();
      await expect(svc.updateSettings(owner(), { budgets: { monthlyTokens: 4_000_000_000 } })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('debug retention always has an expiry within 7 days', async () => {
      const { svc } = setup();
      await expect(svc.updateSettings(owner(), { debugRetention: { enabled: true } })).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.updateSettings(owner(), { debugRetention: { enabled: true, hours: 500 } })).rejects.toBeInstanceOf(BadRequestException);
      const dto = await svc.updateSettings(owner(), { debugRetention: { enabled: true, hours: 2 } });
      expect(dto.debugRetention.enabled).toBe(true);
      const exp = new Date(dto.debugRetention.expiresAt!).getTime();
      expect(exp).toBeGreaterThan(Date.now() + 1.9 * 3_600_000);
      expect(exp).toBeLessThan(Date.now() + 2.1 * 3_600_000);
      const off = await svc.updateSettings(owner(), { debugRetention: { enabled: false } });
      expect(off.debugRetention).toEqual({ enabled: false, expiresAt: null });
    });
  });

  describe('loadGatewayState', () => {
    it('treats an expired debug window as off', async () => {
      const { svc } = setup({ row: { ai_enabled: true, debug_retention_enabled: true, debug_retention_expires_at: new Date(Date.now() - 1000) } });
      const st = await svc.loadGatewayState(ORG_A);
      expect(st.debug.enabled).toBe(false);
      expect(st.policy.aiEnabled).toBe(true);
    });
  });
});
