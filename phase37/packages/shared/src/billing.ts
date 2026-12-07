// Billing wire types and PURE billing math (Phase 7c). No I/O, no clocks, no randomness: every function here is
// deterministic so the accuracy tests can pin exact outputs.
//
// Money rules (also enforced by the DB CHECKs in migration 0033):
//   - amounts are integer cents (USD); LLM cost is integer micro-dollars (1 cent = 10_000 micros);
//   - rounding happens ONCE per invoice line, half away from zero, on exact integer (BigInt) arithmetic;
//   - never floating point for money.
// Tax is out of scope: the provider (Stripe Tax) owns it. Invoices shown in the app are a read-only mirror.

import { z } from 'zod';

export const FEATURE_BILLING_ENV = 'FEATURE_BILLING_ENABLED';

export const USAGE_METERS = ['audit_run', 'monitoring_run', 'llm_cost_micros'] as const;
export type UsageMeter = (typeof USAGE_METERS)[number];

export const MICROS_PER_CENT = 10_000;
export const BPS_DENOMINATOR = 10_000;

// ------------------------------------------------------------------ DTOs
export const PlanDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  baseCents: z.number().int().nonnegative(),
  includedAuditRuns: z.number().int().nonnegative(),
  overageCentsPerRun: z.number().int().nonnegative(),
  hardCapAuditRuns: z.boolean(),
  includedLlmCostMicros: z.number().int().nonnegative(),
  llmMarkupBps: z.number().int().nonnegative(),
  maxMonitoringSchedules: z.number().int().nonnegative(),
  monitoringMinIntervalMin: z.number().int().min(15),
  monitoringRunsPerMonth: z.number().int().nonnegative(),
});
export type PlanDto = z.infer<typeof PlanDtoSchema>;

export const SUBSCRIPTION_STATUSES = ['free', 'active', 'past_due', 'canceled'] as const;

export const SubscriptionDtoSchema = z.object({
  planId: z.string(),
  status: z.enum(SUBSCRIPTION_STATUSES),
  currentPeriodStart: z.string().nullable(),
  currentPeriodEnd: z.string().nullable(),
  cancelAtPeriodEnd: z.boolean(),
  // false while FEATURE_BILLING_ENABLED is off: the UI must say "billing is not switched on", not hide it.
  billingEnabled: z.boolean(),
});
export type SubscriptionDto = z.infer<typeof SubscriptionDtoSchema>;

export const UsageSummaryDtoSchema = z.object({
  periodStart: z.string(), // YYYY-MM-DD, UTC month start
  periodEnd: z.string(), // exclusive
  auditRuns: z.number().int().nonnegative(),
  monitoringRuns: z.number().int().nonnegative(),
  llmCostMicros: z.number().int().nonnegative(),
  includedAuditRuns: z.number().int().nonnegative(),
  remainingAuditRuns: z.number().int().nonnegative(),
  /** Estimate from our own metering, NOT an invoice. The UI labels it as such. */
  estimatedLines: z.array(
    z.object({
      kind: z.enum(['base', 'audit_overage', 'llm_overage']),
      description: z.string(),
      quantity: z.number().int().nonnegative(),
      amountCents: z.number().int().nonnegative(),
    }),
  ),
  estimatedTotalCents: z.number().int().nonnegative(),
});
export type UsageSummaryDto = z.infer<typeof UsageSummaryDtoSchema>;

export const INVOICE_STATUSES = ['draft', 'open', 'paid', 'void', 'uncollectible'] as const;
export const InvoiceDtoSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(INVOICE_STATUSES),
  currency: z.string(),
  amountDueCents: z.number().int().nonnegative(),
  amountPaidCents: z.number().int().nonnegative(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  hostedUrl: z.string().nullable(),
  issuedAt: z.string().nullable(),
});
export type InvoiceDto = z.infer<typeof InvoiceDtoSchema>;

export const CheckoutRequestSchema = z.object({ planId: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/) }).strict();
export type CheckoutRequest = z.infer<typeof CheckoutRequestSchema>;
export const RedirectUrlResponseSchema = z.object({ url: z.string().url() });
export type RedirectUrlResponse = z.infer<typeof RedirectUrlResponseSchema>;

// ------------------------------------------------------------------ pure math

/**
 * Integer division rounded half away from zero (so +x and -x round symmetrically, which matters for credits).
 * BigInt inside: cents * micros products can exceed 2^53.
 */
export function roundDiv(numerator: bigint | number, denominator: bigint | number): number {
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  if (d <= 0n) throw new RangeError('denominator must be positive');
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const q = (2n * abs + d) / (2n * d); // floor((2n+d)/2d) == round half up on the magnitude
  return Number(neg ? -q : q);
}

export interface BillingPeriod {
  /** YYYY-MM-DD, first day of the UTC month. */
  start: string;
  /** YYYY-MM-DD, first day of the NEXT UTC month (exclusive). */
  end: string;
  days: number;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** UTC calendar-month period containing `at`. */
export function periodFor(at: Date): BillingPeriod {
  const y = at.getUTCFullYear();
  const m = at.getUTCMonth();
  const next = new Date(Date.UTC(y, m + 1, 1));
  return {
    start: `${y}-${pad(m + 1)}-01`,
    end: `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-01`,
    days: Math.round((next.getTime() - Date.UTC(y, m, 1)) / 86_400_000),
  };
}

/** amount * remaining/total, rounded once. remaining is clamped to [0, total]. */
export function prorateCents(amountCents: number, remainingDays: number, totalDays: number): number {
  if (totalDays <= 0) throw new RangeError('totalDays must be positive');
  const rem = Math.min(Math.max(remainingDays, 0), totalDays);
  return roundDiv(BigInt(amountCents) * BigInt(rem), totalDays);
}

/**
 * Charge (+) or credit (-) for switching plan base prices mid-period. Whole UTC days: the day of the change is
 * billed at the NEW price. Result = round((new - old) * remainingDays / daysInPeriod).
 * `changeAt` must lie inside [periodStart, periodEnd); outside it we clamp (no change before start = full period).
 */
export function planChangeAdjustmentCents(p: {
  oldBaseCents: number;
  newBaseCents: number;
  changeAt: Date;
  periodStart: string; // YYYY-MM-DD
  periodEnd: string; // YYYY-MM-DD exclusive
}): number {
  const startMs = Date.parse(`${p.periodStart}T00:00:00Z`);
  const endMs = Date.parse(`${p.periodEnd}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new RangeError('invalid period');
  }
  const total = Math.round((endMs - startMs) / 86_400_000);
  const changeDayMs = Date.UTC(p.changeAt.getUTCFullYear(), p.changeAt.getUTCMonth(), p.changeAt.getUTCDate());
  const clamped = Math.min(Math.max(changeDayMs, startMs), endMs);
  const remaining = Math.round((endMs - clamped) / 86_400_000);
  return roundDiv(BigInt(p.newBaseCents - p.oldBaseCents) * BigInt(remaining), total);
}

export interface InvoiceLine {
  kind: 'base' | 'audit_overage' | 'llm_overage';
  description: string;
  quantity: number;
  amountCents: number;
}

export interface PlanPricing {
  baseCents: number;
  includedAuditRuns: number;
  overageCentsPerRun: number;
  hardCapAuditRuns: boolean;
  includedLlmCostMicros: number;
  llmMarkupBps: number;
}

export interface UsageTotals {
  auditRuns: number;
  llmCostMicros: number;
}

/**
 * Deterministic estimate of one period's charges. Monitoring runs are counted as audit runs by the metering
 * layer (each starts a real audit), so they are not a separate line here.
 * Hard-capped plans never produce an audit overage line (the runs are refused at start instead).
 */
export function computeInvoiceLines(plan: PlanPricing, usage: UsageTotals): { lines: InvoiceLine[]; totalCents: number } {
  const lines: InvoiceLine[] = [{ kind: 'base', description: 'Plan base price', quantity: 1, amountCents: plan.baseCents }];

  if (!plan.hardCapAuditRuns) {
    const over = Math.max(0, usage.auditRuns - plan.includedAuditRuns);
    if (over > 0) {
      lines.push({
        kind: 'audit_overage',
        description: 'Audit runs above the included amount',
        quantity: over,
        amountCents: over * plan.overageCentsPerRun, // exact integer product, nothing to round
      });
    }
  }

  const overMicros = Math.max(0, usage.llmCostMicros - plan.includedLlmCostMicros);
  if (overMicros > 0) {
    // cost * (1 + markup) converted micros -> cents, rounded once: overMicros * (10000 + bps) / (10000 * 10000)
    const cents = roundDiv(
      BigInt(overMicros) * BigInt(BPS_DENOMINATOR + plan.llmMarkupBps),
      BigInt(BPS_DENOMINATOR) * BigInt(MICROS_PER_CENT),
    );
    if (cents > 0) {
      lines.push({ kind: 'llm_overage', description: 'AI usage above the included amount', quantity: overMicros, amountCents: cents });
    }
  }

  return { lines, totalCents: lines.reduce((s, l) => s + l.amountCents, 0) };
}

/** Whether a NEW audit run may start under the plan's hard cap. Soft-cap plans always allow (overage is billed). */
export function auditRunAllowed(plan: Pick<PlanPricing, 'includedAuditRuns' | 'hardCapAuditRuns'>, usedThisPeriod: number): boolean {
  return !plan.hardCapAuditRuns || usedThisPeriod < plan.includedAuditRuns;
}
