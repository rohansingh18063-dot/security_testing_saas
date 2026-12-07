// Jest. FEATURE_BILLING_ENABLED gate and quota enforcement. Environment is restored after each test.
import { HttpException } from '@nestjs/common';
import { BillingEnabledGuard } from './billing-enabled.guard';
import { isBillingEnabled, readStripeConfig } from './billing.config';
import { PlanService } from './plan.service';

const saved = process.env.FEATURE_BILLING_ENABLED;
afterEach(() => {
  if (saved === undefined) delete process.env.FEATURE_BILLING_ENABLED;
  else process.env.FEATURE_BILLING_ENABLED = saved;
});

describe('isBillingEnabled', () => {
  it('is OFF unless the value is exactly "true"', () => {
    expect(isBillingEnabled({})).toBe(false);
    for (const v of ['false', '', '1', 'TRUE', 'yes', ' true']) expect(isBillingEnabled({ FEATURE_BILLING_ENABLED: v })).toBe(false);
    expect(isBillingEnabled({ FEATURE_BILLING_ENABLED: 'true' })).toBe(true);
  });
});

describe('BillingEnabledGuard', () => {
  it('answers 404 feature_disabled by default and names no variable', () => {
    delete process.env.FEATURE_BILLING_ENABLED;
    let err: unknown;
    try {
      new BillingEnabledGuard().canActivate();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(404);
    const body = (err as HttpException).getResponse() as { code: string; message: string };
    expect(body.code).toBe('feature_disabled');
    expect(JSON.stringify(body)).not.toMatch(/FEATURE_|STRIPE/);
  });

  it('lets the request through only when the flag is "true"', () => {
    process.env.FEATURE_BILLING_ENABLED = 'true';
    expect(new BillingEnabledGuard().canActivate()).toBe(true);
  });
});

describe('readStripeConfig', () => {
  it('needs all three values; a blank counts as unset', () => {
    const full = { STRIPE_SECRET_KEY: 'sk_test_FAKE', STRIPE_WEBHOOK_SECRET: 'whsec_FAKE', APP_BASE_URL: 'https://app.example.test/' };
    expect(readStripeConfig(full)).toEqual({ secretKey: 'sk_test_FAKE', webhookSecret: 'whsec_FAKE', appBaseUrl: 'https://app.example.test' });
    for (const k of Object.keys(full)) {
      expect(readStripeConfig({ ...full, [k]: '  ' })).toBeNull();
      expect(readStripeConfig({ ...full, [k]: undefined })).toBeNull();
    }
  });
});

describe('PlanService.assertAuditRunAllowed', () => {
  const planRow = (hard: boolean) => ({
    id: 'free', name: 'Free', base_cents: 0, included_audit_runs: 20, overage_cents_per_run: 0, hard_cap_audit_runs: hard,
    included_llm_cost_micros: '0', llm_markup_bps: 0, max_monitoring_schedules: 1, monitoring_min_interval_min: 1440, monitoring_runs_per_month: 31,
  });
  const make = (used: number, hard = true) => {
    const query = jest.fn(async () => ({ rows: [planRow(hard)] }));
    const usage = { readPeriod: jest.fn(async () => ({ periodStart: '2026-06-01', auditRuns: used, monitoringRuns: 0, llmCostMicros: 0 })) };
    return { svc: new PlanService(usage as never), client: { query } as never, query, usage };
  };

  it('does nothing and reads nothing while billing is disabled', async () => {
    delete process.env.FEATURE_BILLING_ENABLED;
    const m = make(999);
    await expect(m.svc.assertAuditRunAllowed(m.client, 'org')).resolves.toBeUndefined();
    expect(m.query).not.toHaveBeenCalled();
    expect(m.usage.readPeriod).not.toHaveBeenCalled();
  });

  it('enabled + hard cap reached => 402 quota_exceeded', async () => {
    process.env.FEATURE_BILLING_ENABLED = 'true';
    const m = make(20);
    await expect(m.svc.assertAuditRunAllowed(m.client, 'org')).rejects.toMatchObject({ status: 402 });
  });

  it('enabled + under the cap, or a soft cap, => allowed', async () => {
    process.env.FEATURE_BILLING_ENABLED = 'true';
    const a = make(19);
    await expect(a.svc.assertAuditRunAllowed(a.client, 'org')).resolves.toBeUndefined();
    const b = make(5000, false);
    await expect(b.svc.assertAuditRunAllowed(b.client, 'org')).resolves.toBeUndefined();
  });
});
