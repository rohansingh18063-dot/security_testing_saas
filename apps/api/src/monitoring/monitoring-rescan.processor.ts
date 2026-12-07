import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { MONITORING_QUEUE, periodFor, type MonitoringProfile, type MonitoringRescanJobData, type MonitoringSkipReason } from '@audit/shared';
import { DbService } from '../db/db.service';
import { PlanService } from '../billing/plan.service';
import { UsageService } from '../billing/usage.service';
import type { Env } from '../config/env.schema';
import { isMonitoringEnabled } from './monitoring.config';
import { MONITORING_AUDIT_STARTER, type MonitoringAuditStarter } from './monitoring.ports';
import { STARTED_RUNS_IN_MONTH_SQL } from './monitoring-limits';
import { MONITORING_SYSTEM_USER_ID } from './monitoring-scheduler.service';

export type RescanOutcome = 'started' | 'skipped' | 'failed' | 'duplicate';

interface Gate {
  decision: 'go' | 'skip';
  reason?: MonitoringSkipReason;
  projectId?: string;
  profile?: MonitoringProfile;
  createdBy?: string;
  runId?: string;
}

/**
 * Handles one 'monitoring-rescan' job. Three short steps, never a transaction around the audit creation:
 *   A (tenant tx)  decide: is this run still 'queued', schedule active, within plan limits, nothing in flight?
 *                  If yes, mark the run 'started' BEFORE creating the audit (so a redelivery cannot start a second one).
 *   B (no tx)      create the audit through the normal service (see ScheduleAuditStarter).
 *   C (tenant tx)  record the audit id (or the failure) and the informational 'monitoring_run' usage event.
 * Every non-start is recorded as 'skipped' with a fixed reason: a skipped night is visible, never silent.
 * The audit itself is billed once, by the audit-finish hook, like any other audit.
 */
@Injectable()
export class MonitoringRescanProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonitoringRescanProcessor.name);
  private worker: Worker<MonitoringRescanJobData> | null = null;
  private connection: IORedis | null = null;

  constructor(
    private readonly db: DbService,
    private readonly plans: PlanService,
    private readonly usage: UsageService,
    @Inject(MONITORING_AUDIT_STARTER) private readonly starter: MonitoringAuditStarter,
    @Optional() private readonly config?: ConfigService<Env, true>,
  ) {}

  onModuleInit(): void {
    // No consumer at all while the feature is off: queued jobs (if any) wait, they are not dropped.
    if (!isMonitoringEnabled() || !this.config) return;
    this.connection = new IORedis(this.config.get('REDIS_URL', { infer: true }), { maxRetriesPerRequest: null });
    this.worker = new Worker<MonitoringRescanJobData>(MONITORING_QUEUE, (job) => this.handle(job.data).then(() => undefined), {
      connection: this.connection,
      concurrency: 2,
    });
    this.worker.on('failed', (job, err) => this.logger.warn(`rescan job ${job?.id ?? '?'} failed: ${err?.name ?? 'Error'}`));
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    this.connection?.disconnect();
  }

  async handle(job: MonitoringRescanJobData, now: Date = new Date()): Promise<RescanOutcome> {
    const ctx = { orgId: job.orgId, userId: MONITORING_SYSTEM_USER_ID };
    const slot = new Date(job.slotAt);
    if (Number.isNaN(slot.getTime())) return 'failed';

    // ---- A: decide
    const gate = await this.db.withTenant(ctx, async (client): Promise<Gate> => {
      const res = await client.query<{ run_id: string; status: string; project_id: string; profile: MonitoringProfile; paused: boolean; created_by: string }>(
        `SELECT r.id AS run_id, r.status, s.project_id, s.profile, s.paused, s.created_by
           FROM monitoring_runs r JOIN monitoring_schedules s ON s.id = r.schedule_id
          WHERE r.schedule_id = $1 AND r.slot_at = $2 AND r.org_id = $3
          FOR UPDATE OF r`,
        [job.scheduleId, slot, job.orgId],
      );
      const row = res.rows[0];
      if (!row || row.status !== 'queued') return { decision: 'skip' }; // gone, or already handled: idempotent no-op

      const skip = async (reason: MonitoringSkipReason): Promise<Gate> => {
        await client.query(`UPDATE monitoring_runs SET status = 'skipped', skip_reason = $2, updated_at = now() WHERE id = $1`, [row.run_id, reason]);
        return { decision: 'skip', reason };
      };

      if (!isMonitoringEnabled()) return skip('feature_disabled');
      if (row.paused) return skip('paused');

      // Per-org monthly budget from the plan (applies whether or not billing is enabled).
      const plan = await this.plans.planForOrg(client, job.orgId);
      const month = periodFor(now).start;
      const used = await client.query<{ n: string }>(STARTED_RUNS_IN_MONTH_SQL, [job.orgId, month]);
      if (Number(used.rows[0]?.n ?? 0) >= plan.monitoringRunsPerMonth) return skip('monthly_run_limit');

      // Billing hard cap (no-op while FEATURE_BILLING_ENABLED is off).
      try {
        await this.plans.assertAuditRunAllowed(client, job.orgId, now);
      } catch {
        return skip('monthly_run_limit');
      }

      const busy = await client.query(
        `SELECT 1 FROM audits WHERE org_id = $1 AND project_id = $2 AND status IN ('created', 'queued', 'running') LIMIT 1`,
        [job.orgId, row.project_id],
      );
      if (busy.rows.length > 0) return skip('previous_run_in_progress');

      await client.query(`UPDATE monitoring_runs SET status = 'started', updated_at = now() WHERE id = $1`, [row.run_id]);
      return { decision: 'go', projectId: row.project_id, profile: row.profile, createdBy: row.created_by, runId: row.run_id };
    });
    if (gate.decision === 'skip') return gate.reason ? 'skipped' : 'duplicate';

    // ---- B: create the audit (its own transactions; no tx held here)
    let auditId: string | null = null;
    let failure: MonitoringSkipReason | null = null;
    try {
      auditId = (await this.starter.start({ orgId: job.orgId, userId: gate.createdBy!, projectId: gate.projectId!, profile: gate.profile! })).auditId;
    } catch (e) {
      const status = (e as { status?: number; getStatus?: () => number })?.getStatus?.() ?? (e as { status?: number })?.status;
      failure = status === 404 || status === 400 ? 'no_snapshot' : 'start_failed';
    }

    // ---- C: record
    await this.db.withTenant(ctx, async (client) => {
      if (auditId) {
        await client.query(`UPDATE monitoring_runs SET audit_id = $2, updated_at = now() WHERE id = $1`, [gate.runId, auditId]);
        // Informational meter only (the audit itself is billed once when it finishes).
        await this.usage.record(client, { orgId: job.orgId, projectId: gate.projectId, meter: 'monitoring_run', quantity: 1, sourceId: gate.runId!, occurredAt: now });
      } else {
        const status = failure === 'no_snapshot' ? 'skipped' : 'failed';
        await client.query(`UPDATE monitoring_runs SET status = $2, skip_reason = $3, updated_at = now() WHERE id = $1`, [gate.runId, status, failure]);
      }
    });
    this.logger.log(`rescan ${job.scheduleId}: ${auditId ? 'started' : failure}`);
    return auditId ? 'started' : failure === 'no_snapshot' ? 'skipped' : 'failed';
  }
}
