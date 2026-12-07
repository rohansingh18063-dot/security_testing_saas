import { Injectable, Logger, Optional } from '@nestjs/common';
import type { AiBudgetSettings, AiBudgetState, AiUsageBreakdownRow, AiUsageDto, LlmPolicyTier, LlmPurpose } from '@audit/shared';
import { UsageService } from '../billing/usage.service';
import { DbService } from '../db/db.service';

/** Same constant the GitHub module uses for system-initiated tenant work (no human user). */
export const LLM_SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

export type LlmCallOutcome =
  | 'ok'
  | 'cache_hit'
  | 'blocked_policy'
  | 'blocked_redaction'
  | 'blocked_budget'
  | 'provider_error'
  | 'output_rejected';

export interface LlmCallRecord {
  orgId: string;
  auditId?: string;
  findingId?: string;
  purpose: LlmPurpose;
  providerId?: string;
  model?: string;
  policyTier: LlmPolicyTier;
  outcome: LlmCallOutcome;
  errorCode?: string;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
  cached: boolean;
  redactedCount: number;
  redactionBlocked: boolean;
  injectionFlags: number;
  contextRefCount: number;
  promptHash?: string;
  latencyMs?: number;
}

export interface Spend {
  tokens: number;
  costMicros: number;
}

/** UTC start of the month containing `d`, and the start of the next one. */
export function monthWindow(d: Date): { start: Date; end: Date; label: string } {
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  const label = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}`;
  return { start, end, label };
}

/** Parses 'YYYY-MM'. Anything else returns null (the controller answers 400). */
export function parseMonth(s: string): Date | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(s);
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)) : null;
}

/** warning at 80% of any limit, exhausted at 100%. */
export function budgetState(used: Spend, limit: { tokens: number; costMicros: number }): AiBudgetState {
  const fracs = [
    limit.tokens > 0 ? used.tokens / limit.tokens : 1,
    limit.costMicros > 0 ? used.costMicros / limit.costMicros : used.costMicros > 0 ? 1 : 0,
  ];
  const worst = Math.max(...fracs);
  if (worst >= 1) return 'exhausted';
  if (worst >= 0.8) return 'warning';
  return 'ok';
}

const num = (v: unknown): number => Number(v ?? 0);

/**
 * Append-only metering plus the spend queries that budgets use. Every statement uses bound parameters and runs inside
 * DbService.withTenant (RLS org scope). The table has no UPDATE or DELETE grant, so history cannot be rewritten.
 */
@Injectable()
export class LlmMeteringService {
  private readonly logger = new Logger(LlmMeteringService.name);

  constructor(
    private readonly db: DbService,
    // Phase 7c usage meter ('llm_cost_micros'). Optional so the Phase 3 specs (one-argument constructor) stay valid.
    @Optional() private readonly usage?: UsageService,
  ) {}

  /** Inserts one metering row and returns its id. A failure here must fail the call (budgets depend on this table). */
  async record(r: LlmCallRecord): Promise<string> {
    return this.db.withTenant({ orgId: r.orgId, userId: LLM_SYSTEM_USER_ID }, async (c) => {
      const res = await c.query<{ id: string }>(
        `INSERT INTO llm_calls
           (org_id, audit_id, finding_id, purpose, provider, model, policy_tier, outcome, error_code,
            input_tokens, output_tokens, cost_micros, cached, redacted_count, redaction_blocked,
            injection_flags, context_ref_count, prompt_hash, latency_ms)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9,
                 $10::int, $11::int, $12::bigint, $13::boolean, $14::int, $15::boolean,
                 $16::int, $17::int, $18, $19::int)
         RETURNING id`,
        [
          r.orgId,
          r.auditId ?? null,
          r.findingId ?? null,
          r.purpose,
          r.providerId ?? null,
          r.model ?? null,
          r.policyTier,
          r.outcome,
          r.errorCode ?? null,
          r.inputTokens,
          r.outputTokens,
          r.costMicros,
          r.cached,
          r.redactedCount,
          r.redactionBlocked,
          r.injectionFlags,
          r.contextRefCount,
          r.promptHash ?? null,
          r.latencyMs ?? null,
        ],
      );
      const id = res.rows[0]!.id;
      // Billing meter: answered, non-cached calls only. The llm_calls id is the idempotency key (no double count). Own
      // savepoint, so a metering problem can never abort the budget row that was just written.
      if (this.usage && r.outcome === 'ok' && !r.cached && Number.isSafeInteger(r.costMicros) && r.costMicros > 0) {
        await c.query('SAVEPOINT llm_usage_meter');
        try {
          await this.usage.record(c, { orgId: r.orgId, meter: 'llm_cost_micros', quantity: r.costMicros, sourceId: id });
          await c.query('RELEASE SAVEPOINT llm_usage_meter');
        } catch {
          await c.query('ROLLBACK TO SAVEPOINT llm_usage_meter');
          this.logger.warn('usage meter write failed (llm call recorded)');
        }
      }
      return id;
    });
  }

  /**
   * Stores the REDACTED prompt and reply for debugging. Callers only invoke this while the org's debug retention is on and
   * not expired. The expiry is passed in (the SQL CHECK enforces at most 7 days), so retention can never be open-ended.
   */
  async recordDebug(orgId: string, callId: string, promptRedacted: string, responseRedacted: string, expiresAt: Date): Promise<void> {
    await this.db.withTenant({ orgId, userId: LLM_SYSTEM_USER_ID }, async (c) => {
      await c.query(
        `INSERT INTO llm_call_debug (org_id, llm_call_id, prompt_redacted, response_redacted, expires_at)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5::timestamptz)`,
        [orgId, callId, promptRedacted, responseRedacted, expiresAt.toISOString()],
      );
    });
  }

  /** Tokens and cost spent by answered (non-cached) calls in the window. Blocked and cached rows are zero by constraint. */
  async monthSpend(orgId: string, month: Date): Promise<Spend> {
    const { start, end } = monthWindow(month);
    return this.db.withTenant({ orgId, userId: LLM_SYSTEM_USER_ID }, async (c) => {
      const res = await c.query<{ tokens: string; cost: string }>(
        `SELECT coalesce(sum(input_tokens + output_tokens), 0)::bigint AS tokens,
                coalesce(sum(cost_micros), 0)::bigint AS cost
           FROM llm_calls
          WHERE org_id = $1::uuid AND created_at >= $2::timestamptz AND created_at < $3::timestamptz`,
        [orgId, start.toISOString(), end.toISOString()],
      );
      return { tokens: num(res.rows[0]?.tokens), costMicros: num(res.rows[0]?.cost) };
    });
  }

  async auditSpend(orgId: string, auditId: string): Promise<Spend> {
    return this.db.withTenant({ orgId, userId: LLM_SYSTEM_USER_ID }, async (c) => {
      const res = await c.query<{ tokens: string; cost: string }>(
        `SELECT coalesce(sum(input_tokens + output_tokens), 0)::bigint AS tokens,
                coalesce(sum(cost_micros), 0)::bigint AS cost
           FROM llm_calls
          WHERE org_id = $1::uuid AND audit_id = $2::uuid`,
        [orgId, auditId],
      );
      return { tokens: num(res.rows[0]?.tokens), costMicros: num(res.rows[0]?.cost) };
    });
  }

  /** Read model for GET /v1/org/ai-usage. Never includes prompts, replies or hashes. */
  async usageReport(
    ctx: { orgId: string; userId: string },
    month: Date,
    budgets: AiBudgetSettings,
    auditId: string | null,
  ): Promise<AiUsageDto> {
    const { start, end, label } = monthWindow(month);
    return this.db.withTenant(ctx, async (c) => {
      const params: unknown[] = [ctx.orgId, start.toISOString(), end.toISOString()];
      let auditFilter = '';
      if (auditId) {
        params.push(auditId);
        auditFilter = ' AND audit_id = $4::uuid';
      }
      const rows = await c.query<{
        purpose: LlmPurpose;
        model: string;
        calls: string;
        cached_calls: string;
        blocked_calls: string;
        input_tokens: string;
        output_tokens: string;
        cost_micros: string;
      }>(
        `SELECT purpose,
                coalesce(model, '') AS model,
                count(*) FILTER (WHERE outcome IN ('ok', 'cache_hit')) AS calls,
                count(*) FILTER (WHERE outcome = 'cache_hit') AS cached_calls,
                count(*) FILTER (WHERE outcome LIKE 'blocked\\_%') AS blocked_calls,
                coalesce(sum(input_tokens), 0) AS input_tokens,
                coalesce(sum(output_tokens), 0) AS output_tokens,
                coalesce(sum(cost_micros), 0) AS cost_micros
           FROM llm_calls
          WHERE org_id = $1::uuid AND created_at >= $2::timestamptz AND created_at < $3::timestamptz${auditFilter}
          GROUP BY purpose, coalesce(model, '')
          ORDER BY purpose, coalesce(model, '')`,
        params,
      );

      const breakdown: AiUsageBreakdownRow[] = [];
      const totals = { calls: 0, cachedCalls: 0, blockedCalls: 0, inputTokens: 0, outputTokens: 0, costMicros: 0 };
      for (const r of rows.rows) {
        totals.calls += num(r.calls);
        totals.cachedCalls += num(r.cached_calls);
        totals.blockedCalls += num(r.blocked_calls);
        totals.inputTokens += num(r.input_tokens);
        totals.outputTokens += num(r.output_tokens);
        totals.costMicros += num(r.cost_micros);
        // Rows that only record blocked attempts have an empty model and no answered calls: not shown as a model row.
        if (r.model !== '') {
          breakdown.push({
            purpose: r.purpose,
            model: r.model,
            calls: num(r.calls),
            cachedCalls: num(r.cached_calls),
            inputTokens: num(r.input_tokens),
            outputTokens: num(r.output_tokens),
            costMicros: num(r.cost_micros),
          });
        }
      }

      // Budget figures always use the full month for the org and the full history for the audit (not the filtered rows).
      const monthRes = await c.query<{ tokens: string; cost: string }>(
        `SELECT coalesce(sum(input_tokens + output_tokens), 0)::bigint AS tokens, coalesce(sum(cost_micros), 0)::bigint AS cost
           FROM llm_calls WHERE org_id = $1::uuid AND created_at >= $2::timestamptz AND created_at < $3::timestamptz`,
        [ctx.orgId, start.toISOString(), end.toISOString()],
      );
      const monthUsed: Spend = { tokens: num(monthRes.rows[0]?.tokens), costMicros: num(monthRes.rows[0]?.cost) };
      let auditUsed: Spend | null = null;
      if (auditId) {
        const a = await c.query<{ tokens: string; cost: string }>(
          `SELECT coalesce(sum(input_tokens + output_tokens), 0)::bigint AS tokens, coalesce(sum(cost_micros), 0)::bigint AS cost
             FROM llm_calls WHERE org_id = $1::uuid AND audit_id = $2::uuid`,
          [ctx.orgId, auditId],
        );
        auditUsed = { tokens: num(a.rows[0]?.tokens), costMicros: num(a.rows[0]?.cost) };
      }

      const monthState = budgetState(monthUsed, { tokens: budgets.monthlyTokens, costMicros: budgets.monthlyCostMicros });
      const auditState = auditUsed
        ? budgetState(auditUsed, { tokens: budgets.perAuditTokens, costMicros: budgets.perAuditCostMicros })
        : 'ok';
      const order: AiBudgetState[] = ['ok', 'warning', 'exhausted'];
      const state = order[Math.max(order.indexOf(monthState), order.indexOf(auditState))]!;

      return {
        month: label,
        auditId,
        totals,
        breakdown,
        budget: {
          state,
          monthlyTokensRemaining: Math.max(0, budgets.monthlyTokens - monthUsed.tokens),
          monthlyCostMicrosRemaining: Math.max(0, budgets.monthlyCostMicros - monthUsed.costMicros),
          auditTokensRemaining: auditUsed ? Math.max(0, budgets.perAuditTokens - auditUsed.tokens) : null,
          auditCostMicrosRemaining: auditUsed ? Math.max(0, budgets.perAuditCostMicros - auditUsed.costMicros) : null,
        },
        note: 'Figures cover AI calls made by the product for this organisation. Cached answers cost nothing. Blocked calls were never sent.',
      };
    });
  }
}
