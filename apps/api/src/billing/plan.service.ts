import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { auditRunAllowed, periodFor, type PlanDto } from '@audit/shared';
import { isBillingEnabled } from './billing.config';
import { UsageService } from './usage.service';

export interface PlanRow {
  id: string;
  name: string;
  base_cents: number;
  included_audit_runs: number;
  overage_cents_per_run: number;
  hard_cap_audit_runs: boolean;
  included_llm_cost_micros: string | number; // bigint arrives as string
  llm_markup_bps: number;
  max_monitoring_schedules: number;
  monitoring_min_interval_min: number;
  monitoring_runs_per_month: number;
}

export const PLAN_COLS = `p.id, p.name, p.base_cents, p.included_audit_runs, p.overage_cents_per_run, p.hard_cap_audit_runs,
  p.included_llm_cost_micros, p.llm_markup_bps, p.max_monitoring_schedules, p.monitoring_min_interval_min,
  p.monitoring_runs_per_month`;

export function toPlanDto(r: PlanRow): PlanDto {
  return {
    id: r.id,
    name: r.name,
    baseCents: r.base_cents,
    includedAuditRuns: r.included_audit_runs,
    overageCentsPerRun: r.overage_cents_per_run,
    hardCapAuditRuns: r.hard_cap_audit_runs,
    includedLlmCostMicros: Number(r.included_llm_cost_micros),
    llmMarkupBps: r.llm_markup_bps,
    maxMonitoringSchedules: r.max_monitoring_schedules,
    monitoringMinIntervalMin: r.monitoring_min_interval_min,
    monitoringRunsPerMonth: r.monitoring_runs_per_month,
  };
}

/** Resolves the plan an org is on and enforces the audit-run quota. */
@Injectable()
export class PlanService {
  constructor(private readonly usage: UsageService) {}

  /**
   * The org's effective plan. No subscription row, a canceled subscription, or an unknown plan id all fall back to
   * 'free' (fail to the most restrictive plan, never to an unlimited one). past_due keeps its plan: we do not
   * downgrade on a payment retry; dunning policy belongs to the owner/provider.
   */
  async planForOrg(client: PoolClient, orgId: string): Promise<PlanDto> {
    const res = await client.query<PlanRow>(
      `SELECT ${PLAN_COLS}
         FROM plans p
        WHERE p.id = COALESCE(
                (SELECT s.plan_id FROM org_subscriptions s WHERE s.org_id = $1 AND s.status <> 'canceled'), 'free')`,
      [orgId],
    );
    let row = res.rows[0];
    if (!row) {
      // The chosen plan is inactive/hidden by RLS: use free.
      row = (await client.query<PlanRow>(`SELECT ${PLAN_COLS} FROM plans p WHERE p.id = 'free'`)).rows[0];
    }
    if (!row) throw new Error('free plan is missing: migration 0033 was not applied');
    return toPlanDto(row);
  }

  /**
   * Call before STARTING an audit (manual or monitoring). Throws 402 quota_exceeded for hard-capped plans that used
   * their included runs. Skipped entirely while FEATURE_BILLING_ENABLED is off: nobody is capped by a plan that is
   * not being sold. Reads the ledger, not the cached rollup.
   */
  async assertAuditRunAllowed(client: PoolClient, orgId: string, now: Date = new Date()): Promise<void> {
    if (!isBillingEnabled()) return;
    const plan = await this.planForOrg(client, orgId);
    const used = await this.usage.readPeriod(client, orgId, periodFor(now).start);
    if (!auditRunAllowed(plan, used.auditRuns)) {
      throw new HttpException(
        { code: 'quota_exceeded', message: 'Your plan\'s included audit runs for this month are used up' },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
  }
}
