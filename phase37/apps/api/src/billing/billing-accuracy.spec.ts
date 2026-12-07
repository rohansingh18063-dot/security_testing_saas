// Jest. Pure billing math with fixed fixtures: no database, no clock, no network. Every expected number below is
// worked out by hand in the comment next to it so a reviewer can re-check the arithmetic.
import {
  auditRunAllowed,
  computeInvoiceLines,
  periodFor,
  planChangeAdjustmentCents,
  prorateCents,
  roundDiv,
  type PlanPricing,
} from '@audit/shared';

describe('roundDiv (half away from zero, exact integers)', () => {
  it.each([
    [5, 2, 3], // 2.5 -> 3
    [-5, 2, -3], // -2.5 -> -3 (symmetric)
    [4, 3, 1], // 1.33 -> 1
    [5, 3, 2], // 1.67 -> 2
    [-4, 3, -1],
    [1, 2, 1], // 0.5 -> 1
    [0, 7, 0],
  ])('roundDiv(%i, %i) = %i', (n, d, want) => {
    expect(roundDiv(n, d)).toBe(want);
  });

  it('is exact beyond 2^53 (BigInt), where floating point would be wrong', () => {
    // (2^60 + 1) / 2 = 2^59 + 0.5 -> rounds up to 2^59 + 1
    expect(roundDiv(2n ** 60n + 1n, 2)).toBe(Number(2n ** 59n + 1n));
  });

  it('rejects a non-positive denominator', () => {
    expect(() => roundDiv(1, 0)).toThrow(RangeError);
    expect(() => roundDiv(1, -3)).toThrow(RangeError);
  });
});

describe('periodFor (UTC calendar month)', () => {
  it('handles leap February and year rollover', () => {
    expect(periodFor(new Date('2024-02-15T12:00:00Z'))).toEqual({ start: '2024-02-01', end: '2024-03-01', days: 29 });
    expect(periodFor(new Date('2026-02-28T23:59:59Z'))).toEqual({ start: '2026-02-01', end: '2026-03-01', days: 28 });
    expect(periodFor(new Date('2026-12-31T23:59:59Z'))).toEqual({ start: '2026-12-01', end: '2027-01-01', days: 31 });
  });

  it('uses UTC, not local time: 00:30Z on the 1st is the NEW month', () => {
    expect(periodFor(new Date('2026-07-01T00:30:00Z')).start).toBe('2026-07-01');
    expect(periodFor(new Date('2026-06-30T23:30:00Z')).start).toBe('2026-06-01');
  });
});

describe('prorateCents', () => {
  it.each([
    [2900, 10, 30, 967], // 966.67 -> 967
    [1000, 1, 3, 333], // 333.33 -> 333
    [2000, 1, 3, 667], // 666.67 -> 667
    [2900, 30, 30, 2900],
    [2900, 0, 30, 0],
    [100, -5, 30, 0], // remaining clamped to 0
    [100, 99, 30, 100], // remaining clamped to total
  ])('prorateCents(%i, %i, %i) = %i', (amount, rem, total, want) => {
    expect(prorateCents(amount, rem, total)).toBe(want);
  });
});

describe('planChangeAdjustmentCents (change day is billed at the NEW price)', () => {
  const june = { periodStart: '2026-06-01', periodEnd: '2026-07-01' }; // 30 days

  it('upgrade on 16 June: 15 days remain -> (9900-2900)*15/30 = 3500', () => {
    expect(
      planChangeAdjustmentCents({ oldBaseCents: 2900, newBaseCents: 9900, changeAt: new Date('2026-06-16T10:00:00Z'), ...june }),
    ).toBe(3500);
  });

  it('downgrade is the exact negative (credit)', () => {
    expect(
      planChangeAdjustmentCents({ oldBaseCents: 9900, newBaseCents: 2900, changeAt: new Date('2026-06-16T10:00:00Z'), ...june }),
    ).toBe(-3500);
  });

  it('rounds credits and charges symmetrically: 1001 * 10/30 = 333.67 -> 334 / -334', () => {
    const at = new Date('2026-06-21T00:00:00Z'); // 10 days remain
    expect(planChangeAdjustmentCents({ oldBaseCents: 0, newBaseCents: 1001, changeAt: at, ...june })).toBe(334);
    expect(planChangeAdjustmentCents({ oldBaseCents: 1001, newBaseCents: 0, changeAt: at, ...june })).toBe(-334);
  });

  it('clamps: a change before the period starts is the full difference, on the last day it is 1/30', () => {
    expect(
      planChangeAdjustmentCents({ oldBaseCents: 0, newBaseCents: 3000, changeAt: new Date('2026-05-20T00:00:00Z'), ...june }),
    ).toBe(3000);
    expect(
      planChangeAdjustmentCents({ oldBaseCents: 0, newBaseCents: 3000, changeAt: new Date('2026-06-30T23:00:00Z'), ...june }),
    ).toBe(100);
  });

  it('works in a 28-day February', () => {
    // change on 15 Feb: 14 days remain of 28 -> half
    expect(
      planChangeAdjustmentCents({
        oldBaseCents: 0,
        newBaseCents: 2800,
        changeAt: new Date('2026-02-15T00:00:00Z'),
        periodStart: '2026-02-01',
        periodEnd: '2026-03-01',
      }),
    ).toBe(1400);
  });

  it('rejects an inverted period', () => {
    expect(() =>
      planChangeAdjustmentCents({ oldBaseCents: 0, newBaseCents: 1, changeAt: new Date(), periodStart: '2026-07-01', periodEnd: '2026-06-01' }),
    ).toThrow(RangeError);
  });
});

describe('computeInvoiceLines', () => {
  const soft: PlanPricing = {
    baseCents: 2900,
    includedAuditRuns: 100,
    overageCentsPerRun: 5,
    hardCapAuditRuns: false,
    includedLlmCostMicros: 1_000_000,
    llmMarkupBps: 2000, // +20%
  };

  it('base only when usage is within the included amounts', () => {
    const r = computeInvoiceLines(soft, { auditRuns: 100, llmCostMicros: 1_000_000 });
    expect(r.lines.map((l) => l.kind)).toEqual(['base']);
    expect(r.totalCents).toBe(2900);
  });

  it('audit overage: 30 runs over * 5c = 150; LLM: 2,500,000 micros * 1.2 = 3,000,000 micros = 300c; total 3350', () => {
    const r = computeInvoiceLines(soft, { auditRuns: 130, llmCostMicros: 3_500_000 });
    expect(r.lines).toEqual([
      { kind: 'base', description: 'Plan base price', quantity: 1, amountCents: 2900 },
      { kind: 'audit_overage', description: 'Audit runs above the included amount', quantity: 30, amountCents: 150 },
      { kind: 'llm_overage', description: 'AI usage above the included amount', quantity: 2_500_000, amountCents: 300 },
    ]);
    expect(r.totalCents).toBe(3350);
  });

  it('rounds the LLM line ONCE: 15,000 micros * 1.3333 = 1.99995c -> 2c', () => {
    const plan = { ...soft, includedLlmCostMicros: 0, llmMarkupBps: 3333 };
    expect(computeInvoiceLines(plan, { auditRuns: 0, llmCostMicros: 15_000 }).lines.at(-1)?.amountCents).toBe(2);
  });

  it('half a cent rounds up (5,000 micros, no markup = 0.5c -> 1c); a sub-half-cent amount makes no line', () => {
    const plan = { ...soft, includedLlmCostMicros: 0, llmMarkupBps: 0 };
    expect(computeInvoiceLines(plan, { auditRuns: 0, llmCostMicros: 5_000 }).lines.at(-1)?.amountCents).toBe(1);
    expect(computeInvoiceLines(plan, { auditRuns: 0, llmCostMicros: 4_999 }).lines.map((l) => l.kind)).toEqual(['base']);
  });

  it('a hard-capped plan never bills audit overage (runs are refused instead)', () => {
    const r = computeInvoiceLines({ ...soft, hardCapAuditRuns: true }, { auditRuns: 500, llmCostMicros: 0 });
    expect(r.lines.map((l) => l.kind)).toEqual(['base']);
  });

  it('is deterministic: same input, same output, input not mutated', () => {
    const usage = { auditRuns: 130, llmCostMicros: 3_500_000 };
    const copy = { ...usage };
    expect(computeInvoiceLines(soft, usage)).toEqual(computeInvoiceLines(soft, usage));
    expect(usage).toEqual(copy);
  });
});

describe('auditRunAllowed', () => {
  it('hard cap: allowed while used < included, refused at the limit', () => {
    const p = { includedAuditRuns: 20, hardCapAuditRuns: true };
    expect(auditRunAllowed(p, 19)).toBe(true);
    expect(auditRunAllowed(p, 20)).toBe(false);
  });
  it('soft cap: always allowed (overage is billed)', () => {
    expect(auditRunAllowed({ includedAuditRuns: 20, hardCapAuditRuns: false }, 9999)).toBe(true);
  });
});
