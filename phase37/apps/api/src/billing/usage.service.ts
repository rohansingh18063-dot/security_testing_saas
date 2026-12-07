import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { periodFor, type UsageMeter } from '@audit/shared';

export interface UsageRecord {
  orgId: string;
  projectId?: string | null;
  meter: UsageMeter;
  /** audit_run / monitoring_run: 1. llm_cost_micros: integer micro-dollars. */
  quantity: number;
  /** The row that caused the usage (audit id, llm_calls id, monitoring_runs id). Part of the idempotency key. */
  sourceId: string;
  occurredAt?: Date;
}

export interface Rollup {
  periodStart: string;
  auditRuns: number;
  monitoringRuns: number;
  llmCostMicros: number;
}

/**
 * Usage metering. All methods take the caller's tenant client (RLS scoped) so metering commits or rolls back
 * together with whatever caused it (for audits: inside the finish transaction).
 *
 * Idempotency: usage_events has UNIQUE (org_id, meter, source_id) and the insert is ON CONFLICT DO NOTHING, so a
 * replayed audit finish, a retried LLM call record or a re-delivered job can never count twice. The rollup is
 * RECOMPUTED from the ledger with SUM() on every record (not incremented), so it cannot drift either.
 * Only counts, ids and numbers are stored: no project names, no findings, no prompts.
 */
@Injectable()
export class UsageService {
  /** Returns true when a NEW event was stored, false when this source was already counted. */
  async record(client: PoolClient, r: UsageRecord): Promise<boolean> {
    if (!Number.isSafeInteger(r.quantity) || r.quantity < 0) throw new RangeError('quantity must be a non-negative integer');
    const at = r.occurredAt ?? new Date();
    const period = periodFor(at).start;
    const ins = await client.query(
      `INSERT INTO usage_events (org_id, project_id, meter, quantity, source_id, period_start, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7)
       ON CONFLICT (org_id, meter, source_id) DO NOTHING
       RETURNING id`,
      [r.orgId, r.projectId ?? null, r.meter, r.quantity, r.sourceId, period, at],
    );
    const isNew = (ins.rowCount ?? 0) > 0;
    // Always refresh: harmless on replay (same SUM), and heals a rollup row that was lost.
    await this.refreshRollup(client, r.orgId, period);
    return isNew;
  }

  /** Recomputes one period's totals from the append-only ledger and upserts them. */
  async refreshRollup(client: PoolClient, orgId: string, periodStart: string): Promise<Rollup> {
    const res = await client.query<{ audit_runs: string; monitoring_runs: string; llm_cost_micros: string }>(
      `INSERT INTO usage_rollups (org_id, period_start, audit_runs, monitoring_runs, llm_cost_micros, computed_at)
       SELECT $1, $2::date,
              COALESCE(SUM(quantity) FILTER (WHERE meter = 'audit_run'), 0),
              COALESCE(SUM(quantity) FILTER (WHERE meter = 'monitoring_run'), 0),
              COALESCE(SUM(quantity) FILTER (WHERE meter = 'llm_cost_micros'), 0),
              now()
         FROM usage_events WHERE org_id = $1 AND period_start = $2::date
       ON CONFLICT (org_id, period_start) DO UPDATE
         SET audit_runs = EXCLUDED.audit_runs,
             monitoring_runs = EXCLUDED.monitoring_runs,
             llm_cost_micros = EXCLUDED.llm_cost_micros,
             computed_at = EXCLUDED.computed_at
       RETURNING audit_runs, monitoring_runs, llm_cost_micros`,
      [orgId, periodStart],
    );
    return toRollup(periodStart, res.rows[0]);
  }

  /** Reads totals straight from the ledger (never trusts the cached rollup row for a decision). */
  async readPeriod(client: PoolClient, orgId: string, periodStart: string): Promise<Rollup> {
    const res = await client.query<{ audit_runs: string; monitoring_runs: string; llm_cost_micros: string }>(
      `SELECT COALESCE(SUM(quantity) FILTER (WHERE meter = 'audit_run'), 0)       AS audit_runs,
              COALESCE(SUM(quantity) FILTER (WHERE meter = 'monitoring_run'), 0)  AS monitoring_runs,
              COALESCE(SUM(quantity) FILTER (WHERE meter = 'llm_cost_micros'), 0) AS llm_cost_micros
         FROM usage_events WHERE org_id = $1 AND period_start = $2::date`,
      [orgId, periodStart],
    );
    return toRollup(periodStart, res.rows[0]);
  }
}

function toRollup(periodStart: string, row?: { audit_runs: string; monitoring_runs: string; llm_cost_micros: string }): Rollup {
  // pg returns bigint / numeric SUMs as strings. Values stay far below 2^53 (micro-dollars: ~9e9 dollars).
  return {
    periodStart,
    auditRuns: Number(row?.audit_runs ?? 0),
    monitoringRuns: Number(row?.monitoring_runs ?? 0),
    llmCostMicros: Number(row?.llm_cost_micros ?? 0),
  };
}
